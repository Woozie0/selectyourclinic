import { generateKeyPairSync, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { getEnv } from "../src/config/env.js";
import { closeAppPool, withDbContext } from "../src/db/client.js";
import { clinicMembers, clinics, users } from "../src/db/schema.js";
import { closeValkey } from "../src/infra/valkey.js";
import { EdDsaJwtService } from "../src/security/auth/jwt.js";
import { hashPassword } from "../src/security/auth/password.js";
import { computeBlindIndex } from "../src/security/crypto/index.js";

function generateTestEd25519Keys() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    privateKeyB64: Buffer.from(
      privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
      "utf8",
    ).toString("base64"),
    publicKeyB64: Buffer.from(
      publicKey.export({ format: "pem", type: "spki" }).toString(),
      "utf8",
    ).toString("base64"),
  };
}

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const MAC_CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

describe("Offline Client IP, Geolocation & Device Telemetry (Admin-Only)", () => {
  let app: FastifyInstance;
  const baseEnv = getEnv();
  const origin = baseEnv.CORS_ALLOWED_ORIGINS[0] || "http://localhost:3000";
  const createdUserIds: string[] = [];

  let superAdminId: string;
  let superAdminToken: string;
  let regularAdminToken: string;
  let clinicAdminToken: string;

  let testPatientId: string;
  let testPatientToken: string;
  const testEmail = `telemetry-${randomUUID()}@patient.local`;
  const testPhone = `+336${String(Math.floor(10000000 + Math.random() * 89999999))}`;
  const testPassword = "TelemetryPassword!2026";

  beforeAll(async () => {
    const keys = generateTestEd25519Keys();
    const testEnv = {
      ...baseEnv,
      TRUST_PROXY: true,
      SUPER_ADMIN_EMAIL: "",
      JWT_KID: "syc-telemetry-test-kid",
      JWT_ED25519_PRIVATE_KEY_B64: keys.privateKeyB64,
      JWT_ED25519_PUBLIC_KEY_B64: keys.publicKeyB64,
    };

    app = await buildApp({ env: testEnv });
    await app.ready();

    const jwtService = new EdDsaJwtService(testEnv);

    const lookup = await withDbContext(
      { userId: "00000000-0000-4000-8000-000000000000", role: "SUPER_ADMIN" },
      async (tx) => {
        const [sup] = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.role, "SUPER_ADMIN"))
          .limit(1);
        const [clinic] = await tx.select({ id: clinics.id }).from(clinics).limit(1);
        return { sup, clinic };
      },
    );

    superAdminId = lookup.sup!.id;
    superAdminToken = await jwtService.signAccessToken({
      sub: superAdminId,
      role: "SUPER_ADMIN",
      cid: null,
      mfa: true,
      sid: randomUUID(),
    });

    const regularAdminId = randomUUID();
    const clinicAdminId = randomUUID();
    createdUserIds.push(regularAdminId, clinicAdminId);
    const passHash = await hashPassword("TelemetryAdmin!2026");
    const regAdminEmail = `tel-admin-${randomUUID()}@selectyourclinic.local`;
    const cliAdminEmail = `tel-clinic-${randomUUID()}@selectyourclinic.local`;

    await withDbContext(
      { userId: superAdminId, role: "SUPER_ADMIN" },
      async (tx) => {
        await tx.insert(users).values([
          {
            id: regularAdminId,
            emailNormalized: regAdminEmail,
            emailBlindIdx: computeBlindIndex(regAdminEmail, baseEnv.SYC_BLIND_INDEX_PEPPER_HEX),
            passwordHash: passHash,
            role: "PLATFORM_ADMIN",
            isActive: true,
          },
          {
            id: clinicAdminId,
            emailNormalized: cliAdminEmail,
            emailBlindIdx: computeBlindIndex(cliAdminEmail, baseEnv.SYC_BLIND_INDEX_PEPPER_HEX),
            passwordHash: passHash,
            role: "CLINIC_ADMIN",
            isActive: true,
          },
        ]);
        await tx.insert(clinicMembers).values({
          userId: clinicAdminId,
          clinicId: lookup.clinic!.id,
          memberRole: "CLINIC_ADMIN",
        });
      },
    );

    regularAdminToken = await jwtService.signAccessToken({
      sub: regularAdminId,
      role: "PLATFORM_ADMIN",
      cid: null,
      mfa: true,
      sid: randomUUID(),
    });
    clinicAdminToken = await jwtService.signAccessToken({
      sub: clinicAdminId,
      role: "CLINIC_ADMIN",
      cid: lookup.clinic!.id,
      mfa: true,
      sid: randomUUID(),
    });
  });

  afterAll(async () => {
    await app.close();

    if (createdUserIds.length > 0) {
      const pool = new pg.Pool({ connectionString: baseEnv.DATABASE_MIGRATOR_URL });
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)");
        await client.query("SELECT set_config('app.actor_role', 'SUPER_ADMIN', true)");
        await client.query(
          "DELETE FROM user_sessions WHERE user_id = ANY($1::uuid[])",
          [createdUserIds],
        );
        await client.query(
          "DELETE FROM users WHERE id = ANY($1::uuid[])",
          [createdUserIds],
        );
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
        await pool.end();
      }
    }

    await closeAppPool();
    await closeValkey();
  });

  it("1. Resolves public X-Forwarded-For IP offline and classifies Mobile User-Agent on register", async () => {
    const regRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      headers: {
        origin,
        "x-forwarded-for": "8.8.8.8, 10.0.0.1",
        "user-agent": IPHONE_UA,
      },
      payload: {
        firstName: "Mobile",
        lastName: "Tester",
        email: testEmail,
        phone: testPhone,
        password: testPassword,
      },
    });
    expect(regRes.statusCode).toBe(201);
    const json = regRes.json<{ accessToken: string; user: { id: string } }>();
    testPatientId = json.user.id;
    testPatientToken = json.accessToken;
    createdUserIds.push(testPatientId);

    const [row] = await withDbContext(
      { userId: superAdminId, role: "SUPER_ADMIN" },
      async (tx) => tx.select().from(users).where(eq(users.id, testPatientId)),
    );
    expect(row?.lastIp).toBe("8.8.8.8");
    expect(row?.lastCountry).toBe("US");
    expect(row?.lastDeviceType).toBe("mobile");
    expect(row?.lastDeviceModel).toMatch(/iPhone/i);
    expect(row?.lastOs).toMatch(/iOS/i);
    expect(row?.lastBrowser).toMatch(/Safari/i);
    expect(row?.lastSeenAt).not.toBeNull();
  });

  it("2. Re-classifies as Desktop on macOS Chrome login and handles private IPs gracefully", async () => {
    const loginRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin,
        "x-forwarded-for": "192.168.1.42",
        "user-agent": MAC_CHROME_UA,
      },
      payload: { identifier: testEmail, password: testPassword },
    });
    expect(loginRes.statusCode).toBe(200);

    const [row] = await withDbContext(
      { userId: superAdminId, role: "SUPER_ADMIN" },
      async (tx) => tx.select().from(users).where(eq(users.id, testPatientId)),
    );
    expect(row?.lastIp).toBe("192.168.1.42");
    expect(row?.lastCountry).toBeNull(); // Private IP -> null gracefully
    expect(row?.lastDeviceType).toBe("desktop");
    expect(row?.lastOs).toMatch(/macOS/i);
    expect(row?.lastBrowser).toMatch(/Chrome/i);
  });

  it("3. Restricts telemetry to admins and restricts raw IP strictly to SUPER_ADMIN", async () => {
    // PATIENT and CLINIC_ADMIN get 403 on /admin/users
    const patRes = await app.inject({
      method: "GET",
      url: "/api/v1/admin/users?limit=200",
      headers: { authorization: `Bearer ${testPatientToken}` },
    });
    expect(patRes.statusCode).toBe(403);

    const cliRes = await app.inject({
      method: "GET",
      url: "/api/v1/admin/users?limit=200",
      headers: { authorization: `Bearer ${clinicAdminToken}` },
    });
    expect(cliRes.statusCode).toBe(403);

    // /auth/me does NOT expose lastIp
    const meRes = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${testPatientToken}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json<Record<string, unknown>>().lastIp).toBeUndefined();

    // Regular PLATFORM_ADMIN gets device/location but NOT raw lastIp
    const adminList = await app.inject({
      method: "GET",
      url: "/api/v1/admin/users?limit=200",
      headers: { authorization: `Bearer ${regularAdminToken}` },
    });
    expect(adminList.statusCode).toBe(200);
    const adminRow = adminList
      .json<{ items: Array<{ id: string; lastIp: string | null; lastDeviceType: string | null }> }>()
      .items.find((u) => u.id === testPatientId);
    expect(adminRow?.lastDeviceType).toBe("desktop");
    expect(adminRow?.lastIp).toBeNull();

    // SUPER_ADMIN receives full device, location, AND lastIp
    const superList = await app.inject({
      method: "GET",
      url: "/api/v1/admin/users?limit=200",
      headers: { authorization: `Bearer ${superAdminToken}` },
    });
    expect(superList.statusCode).toBe(200);
    const superRow = superList
      .json<{ items: Array<{ id: string; lastIp: string | null; lastDeviceType: string | null }> }>()
      .items.find((u) => u.id === testPatientId);
    expect(superRow?.lastIp).toBe("192.168.1.42");
    expect(superRow?.lastDeviceType).toBe("desktop");
  });

  it("4. Deleting an account (GDPR crypto-shredding) nullifies all stored IP/location/device fields", async () => {
    const forgetRes = await app.inject({
      method: "DELETE",
      url: "/api/v1/patients/me/forget",
      headers: {
        authorization: `Bearer ${testPatientToken}`,
        origin,
      },
      payload: { confirmErase: "ERASE_MY_MEDICAL_DATA" },
    });
    expect(forgetRes.statusCode).toBe(200);

    const [row] = await withDbContext(
      { userId: superAdminId, role: "SUPER_ADMIN" },
      async (tx) => tx.select().from(users).where(eq(users.id, testPatientId)),
    );
    expect(row?.lastIp).toBeNull();
    expect(row?.lastCountry).toBeNull();
    expect(row?.lastRegion).toBeNull();
    expect(row?.lastCity).toBeNull();
    expect(row?.lastDeviceType).toBeNull();
    expect(row?.lastOs).toBeNull();
    expect(row?.lastBrowser).toBeNull();
    expect(row?.lastDeviceModel).toBeNull();
    expect(row?.lastSeenAt).toBeNull();
  });
});
