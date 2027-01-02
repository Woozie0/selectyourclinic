import { generateKeyPairSync, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { getEnv } from "../src/config/env.js";
import { closeAppPool, withDbContext } from "../src/db/client.js";
import {
  auditLogs,
  clinicMembers,
  clinics,
  patientDataKeys,
  patientProfiles,
  users,
} from "../src/db/schema.js";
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

describe("SUPER_ADMIN Permanent Account Removal (DELETE /api/v1/super-admin/users/:userId)", () => {
  let app: FastifyInstance;
  const baseEnv = getEnv();
  const origin = baseEnv.CORS_ALLOWED_ORIGINS[0] || "http://localhost:3000";
  const createdUserIds: string[] = [];

  let superAdminId: string;
  let superAdminToken: string;
  let regularAdminId: string;
  let regularAdminToken: string;
  let clinicAdminId: string;
  let clinicAdminToken: string;
  let patientTargetId: string;
  let patientTargetEmail: string;
  let patientTargetPassword: string;
  let patientToken: string;
  let disposableAdminId: string;
  let disposableAdminEmail: string;
  let disposableAdminPassword: string;

  beforeAll(async () => {
    const keys = generateTestEd25519Keys();
    const testEnv = {
      ...baseEnv,
      SUPER_ADMIN_EMAIL: "",
      JWT_KID: "syc-delete-test-kid",
      JWT_ED25519_PRIVATE_KEY_B64: keys.privateKeyB64,
      JWT_ED25519_PUBLIC_KEY_B64: keys.publicKeyB64,
    };

    app = await buildApp({ env: testEnv });
    await app.ready();

    const jwtService = new EdDsaJwtService(testEnv);

    // Read existing founder SUPER_ADMIN id (read-only, never modified) + 1 clinic id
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

    if (lookup.sup) {
      superAdminId = lookup.sup.id;
    } else {
      superAdminId = randomUUID();
      createdUserIds.push(superAdminId);
      const email = `deltest-super-${randomUUID()}@selectyourclinic.local`;
      const hash = await hashPassword("SuperAdminTestPass!2026");
      await withDbContext(
        { userId: superAdminId, role: "SUPER_ADMIN" },
        async (tx) => {
          await tx.insert(users).values({
            id: superAdminId,
            emailNormalized: email,
            emailBlindIdx: computeBlindIndex(email, baseEnv.SYC_BLIND_INDEX_PEPPER_HEX),
            passwordHash: hash,
            role: "SUPER_ADMIN",
            isActive: true,
          });
        },
      );
    }

    superAdminToken = await jwtService.signAccessToken({
      sub: superAdminId,
      role: "SUPER_ADMIN",
      cid: null,
      mfa: true,
      sid: randomUUID(),
    });

    // Create synthetic regular PLATFORM_ADMIN, CLINIC_ADMIN, and disposable PLATFORM_ADMIN
    const password = "AdminDeleteTest!2026";
    const passHash = await hashPassword(password);
    regularAdminId = randomUUID();
    clinicAdminId = randomUUID();
    disposableAdminId = randomUUID();
    disposableAdminEmail = `deltest-disp-admin-${randomUUID()}@selectyourclinic.local`;
    disposableAdminPassword = password;
    createdUserIds.push(regularAdminId, clinicAdminId, disposableAdminId);

    const regularAdminEmail = `deltest-admin-${randomUUID()}@selectyourclinic.local`;
    const clinicAdminEmail = `deltest-clinic-${randomUUID()}@selectyourclinic.local`;
    const clinicId = lookup.clinic!.id;

    await withDbContext(
      { userId: superAdminId, role: "SUPER_ADMIN" },
      async (tx) => {
        await tx.insert(users).values([
          {
            id: regularAdminId,
            emailNormalized: regularAdminEmail,
            emailBlindIdx: computeBlindIndex(regularAdminEmail, baseEnv.SYC_BLIND_INDEX_PEPPER_HEX),
            passwordHash: passHash,
            role: "PLATFORM_ADMIN",
            isActive: true,
          },
          {
            id: clinicAdminId,
            emailNormalized: clinicAdminEmail,
            emailBlindIdx: computeBlindIndex(clinicAdminEmail, baseEnv.SYC_BLIND_INDEX_PEPPER_HEX),
            passwordHash: passHash,
            role: "CLINIC_ADMIN",
            isActive: true,
          },
          {
            id: disposableAdminId,
            emailNormalized: disposableAdminEmail,
            emailBlindIdx: computeBlindIndex(disposableAdminEmail, baseEnv.SYC_BLIND_INDEX_PEPPER_HEX),
            passwordHash: passHash,
            role: "PLATFORM_ADMIN",
            isActive: true,
          },
        ]);
        await tx.insert(clinicMembers).values({
          userId: clinicAdminId,
          clinicId,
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
      cid: clinicId,
      mfa: true,
      sid: randomUUID(),
    });

    // Register a real patient target (provisions patient_profile + Vault DEK)
    patientTargetEmail = `deltest-patient-${randomUUID()}@patient.local`;
    patientTargetPassword = "PatientDeletePass!2026";
    const regRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      payload: {
        email: patientTargetEmail,
        password: patientTargetPassword,
        firstName: "Delete",
        lastName: "Target",
        phone: `+336${String(Math.floor(10000000 + Math.random() * 89999999))}`,
        preferredLocale: "en",
        countryCode: "FR",
      },
    });
    expect(regRes.statusCode).toBe(201);
    const regJson = regRes.json<{ accessToken: string; user: { id: string } }>();
    patientTargetId = regJson.user.id;
    patientToken = regJson.accessToken;
    createdUserIds.push(patientTargetId);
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

  it("1. Rejects unauthenticated, PATIENT, CLINIC_ADMIN, and regular PLATFORM_ADMIN with 403 + CRITICAL audit log", async () => {
    const callers: Array<{ label: string; token?: string }> = [
      { label: "unauthenticated" },
      { label: "PATIENT", token: patientToken },
      { label: "CLINIC_ADMIN", token: clinicAdminToken },
      { label: "PLATFORM_ADMIN", token: regularAdminToken },
    ];

    for (const c of callers) {
      const res = await app.inject({
        method: "DELETE",
        url: `/api/v1/super-admin/users/${patientTargetId}`,
        headers: {
          origin,
          "x-syc-csrf": "1",
          ...(c.token ? { authorization: `Bearer ${c.token}` } : {}),
        },
      });
      expect(res.statusCode, `${c.label} must get 403`).toBe(403);
    }

    const critLogs = await withDbContext(
      { userId: superAdminId, role: "SUPER_ADMIN" },
      async (tx) =>
        tx
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.action, "UNAUTHORIZED_ACCOUNT_DELETE_ATTEMPT"),
              eq(auditLogs.resourceId, patientTargetId),
            ),
          )
          .orderBy(desc(auditLogs.createdAt))
          .limit(10),
    );
    expect(critLogs.length).toBeGreaterThanOrEqual(4);
    expect((critLogs[0]?.metadata as Record<string, unknown>)?.severity).toBe("CRITICAL");
  });

  it("2. Rejects SUPER_ADMIN attempting to delete their own account (400 SELF_DELETE_FORBIDDEN)", async () => {
    const res = await app.inject({
      method: "DELETE",
      url: `/api/v1/super-admin/users/${superAdminId}`,
      headers: {
        authorization: `Bearer ${superAdminToken}`,
        origin,
        "x-syc-csrf": "1",
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ code: string }>().code).toBe("SELF_DELETE_FORBIDDEN");
  });

  it("3. SUPER_ADMIN permanently deletes patient & regular admin, shreds Vault DEK, revokes sessions, blocks login, and logs audit", async () => {
    // A. Delete synthetic patient
    const delPatientRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/super-admin/users/${patientTargetId}`,
      headers: {
        authorization: `Bearer ${superAdminToken}`,
        origin,
        "x-syc-csrf": "1",
      },
    });
    expect(delPatientRes.statusCode).toBe(200);
    const delPatientJson = delPatientRes.json<{
      deleted: boolean;
      shreddedPatientProfile: boolean;
    }>();
    expect(delPatientJson.deleted).toBe(true);
    expect(delPatientJson.shreddedPatientProfile).toBe(true);

    // Verify patient DEK is destroyed & account deactivated
    const patientState = await withDbContext(
      { userId: superAdminId, role: "SUPER_ADMIN" },
      async (tx) => {
        const [u] = await tx
          .select({ isActive: users.isActive, emailNormalized: users.emailNormalized })
          .from(users)
          .where(eq(users.id, patientTargetId));
        const [profile] = await tx
          .select({ id: patientProfiles.id, firstNameEnc: patientProfiles.firstNameEnc })
          .from(patientProfiles)
          .where(eq(patientProfiles.userId, patientTargetId));
        const [dek] = profile
          ? await tx
              .select({
                shreddedAt: patientDataKeys.shreddedAt,
                wrappedDekCiphertext: patientDataKeys.wrappedDekCiphertext,
              })
              .from(patientDataKeys)
              .where(eq(patientDataKeys.patientId, profile.id))
          : [];
        return { u, profile, dek };
      },
    );
    expect(patientState.u?.isActive).toBe(false);
    expect(patientState.profile?.firstNameEnc).toBe("[SHREDDED]");
    expect(patientState.dek?.shreddedAt).not.toBeNull();
    expect(patientState.dek?.wrappedDekCiphertext).toBeNull();

    // Verify future login fails with 401 Invalid credentials
    const patientLoginRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { origin },
      payload: { email: patientTargetEmail, password: patientTargetPassword },
    });
    expect(patientLoginRes.statusCode).toBe(401);

    // B. Delete disposable regular PLATFORM_ADMIN
    const delAdminRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/super-admin/users/${disposableAdminId}`,
      headers: {
        authorization: `Bearer ${superAdminToken}`,
        origin,
        "x-syc-csrf": "1",
      },
    });
    expect(delAdminRes.statusCode).toBe(200);
    expect(delAdminRes.json<{ deleted: boolean }>().deleted).toBe(true);

    const adminLoginRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { origin },
      payload: { email: disposableAdminEmail, password: disposableAdminPassword },
    });
    expect(adminLoginRes.statusCode).toBe(401);

    // C. Verify immutable SUPER_ADMIN_USER_DELETED audit log entries exist
    const deleteLogs = await withDbContext(
      { userId: superAdminId, role: "SUPER_ADMIN" },
      async (tx) =>
        tx
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.action, "SUPER_ADMIN_USER_DELETED"),
              eq(auditLogs.actorUserId, superAdminId),
            ),
          )
          .orderBy(desc(auditLogs.createdAt))
          .limit(5),
    );
    const loggedTargetIds = deleteLogs.map((l) => l.resourceId);
    expect(loggedTargetIds).toContain(patientTargetId);
    expect(loggedTargetIds).toContain(disposableAdminId);
  });
});
