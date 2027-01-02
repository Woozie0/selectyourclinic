import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { getEnv } from "../src/config/env.js";
import { closeAppPool, withDbContext } from "../src/db/client.js";
import { clinicMembers, clinics, treatments, users } from "../src/db/schema.js";
import { closeValkey } from "../src/infra/valkey.js";
import { hashPassword } from "../src/security/auth/password.js";
import { generateCurrentTotp } from "../src/security/auth/totp.js";
import { computeBlindIndex } from "../src/security/crypto/index.js";
import type { StorageProvider } from "../src/storage/storage-provider.js";

function createInMemoryStorage(): StorageProvider & { objects: Map<string, Buffer> } {
  const objects = new Map<string, Buffer>();
  return {
    objects,
    async createPresignedUploadUrl({ objectKey }) {
      return `https://mock-vault.local/upload/${encodeURIComponent(objectKey)}`;
    },
    async createPresignedDownloadUrl({ objectKey }) {
      return `https://mock-vault.local/download/${encodeURIComponent(objectKey)}`;
    },
    async putObject({ objectKey, body }) {
      objects.set(objectKey, body);
    },
    async deleteObject({ objectKey }) {
      objects.delete(objectKey);
    },
  };
}

function buildMultipartBody(
  fieldName: string,
  filename: string,
  contentType: string,
  buffer: Buffer,
): { body: Buffer; contentType: string } {
  const boundary = `----SycAdminTestBoundary${randomUUID().replace(/-/g, "")}`;
  const header = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    "utf8",
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return {
    body: Buffer.concat([header, buffer, footer]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

function extractCookies(res: { cookies: Array<{ name: string; value: string }> }): Record<string, string> {
  const map: Record<string, string> = {};
  for (const c of res.cookies) {
    map[c.name] = c.value;
  }
  return map;
}

function formatCookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .filter(([, v]) => v !== "")
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

describe("Admin Patient Test Mode (/admin/patient-preview) — Security, RLS & Isolation", () => {
  let app: FastifyInstance;
  const storage = createInMemoryStorage();
  const createdUserIds: string[] = [];

  let adminUserId: string;
  let adminToken: string;
  let realPatientId: string;
  let realPatientToken: string;
  let clinicAdminId: string;
  let clinicAdminToken: string;
  let clinicIdForQueueCheck: string;
  let treatmentSlug: string;

  const env = getEnv();
  const origin = env.CORS_ALLOWED_ORIGINS[0] || "http://localhost:3000";

  beforeAll(async () => {
    app = await buildApp({ storage });
    await app.ready();

    // Pick one existing verified clinic & treatment from the DB for matching/queue isolation checks
    const catalog = await withDbContext({ role: "PLATFORM_ADMIN" }, async (tx) => {
      const [clinic] = await tx
        .select({ id: clinics.id })
        .from(clinics)
        .limit(1);
      const [treatment] = await tx
        .select({ slug: treatments.slug })
        .from(treatments)
        .limit(1);
      return { clinic, treatment };
    });
    expect(catalog.clinic).toBeTruthy();
    expect(catalog.treatment).toBeTruthy();
    clinicIdForQueueCheck = catalog.clinic!.id;
    treatmentSlug = catalog.treatment!.slug;

    // 1. Create synthetic MFA-verified PLATFORM_ADMIN user directly in DB + sign JWT via login/helper
    const adminEmail = `testmode-admin-${randomUUID()}@selectyourclinic.local`;
    const adminPassword = "AdminTestPassword!2026";
    const adminHash = await hashPassword(adminPassword);
    adminUserId = randomUUID();
    createdUserIds.push(adminUserId);

    const clinicEmail = `testmode-clinic-${randomUUID()}@selectyourclinic.local`;
    const clinicHash = await hashPassword(adminPassword);
    clinicAdminId = randomUUID();
    createdUserIds.push(clinicAdminId);

    await withDbContext({ userId: adminUserId, role: "SUPER_ADMIN" }, async (tx) => {
      await tx.insert(users).values([
        {
          id: adminUserId,
          emailNormalized: adminEmail,
          emailBlindIdx: computeBlindIndex(adminEmail, env.SYC_BLIND_INDEX_PEPPER_HEX),
          passwordHash: adminHash,
          role: "SUPER_ADMIN",
          isActive: true,
          isTestAccount: false,
        },
        {
          id: clinicAdminId,
          emailNormalized: clinicEmail,
          emailBlindIdx: computeBlindIndex(clinicEmail, env.SYC_BLIND_INDEX_PEPPER_HEX),
          passwordHash: clinicHash,
          role: "CLINIC_ADMIN",
          isActive: true,
          isTestAccount: false,
        },
      ]);
      await tx.insert(clinicMembers).values({
        userId: clinicAdminId,
        clinicId: clinicIdForQueueCheck,
        memberRole: "CLINIC_ADMIN",
      });
    });

    // Helper to log in and complete real TOTP MFA enrollment for privileged test accounts
    async function loginWithMfa(email: string, password: string): Promise<string> {
      const loginRes = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { origin },
        payload: { email, password },
      });
      expect(loginRes.statusCode).toBe(200);
      const loginJson = loginRes.json<{ accessToken: string }>();

      const setupRes = await app.inject({
        method: "POST",
        url: "/api/v1/auth/mfa/setup",
        headers: { authorization: `Bearer ${loginJson.accessToken}`, origin },
      });
      expect(setupRes.statusCode).toBe(200);
      const { secretBase32 } = setupRes.json<{ secretBase32: string }>();

      const verifyRes = await app.inject({
        method: "POST",
        url: "/api/v1/auth/mfa/verify",
        headers: { authorization: `Bearer ${loginJson.accessToken}`, origin },
        payload: { code: generateCurrentTotp(secretBase32) },
      });
      expect(verifyRes.statusCode).toBe(200);
      return verifyRes.json<{ accessToken: string }>().accessToken;
    }

    adminToken = await loginWithMfa(adminEmail, adminPassword);
    clinicAdminToken = await loginWithMfa(clinicEmail, adminPassword);

    // 2. Register a real (non-test) patient via the normal public route
    const realEmail = `testmode-real-${randomUUID()}@patient.local`;
    const regRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      payload: {
        email: realEmail,
        password: "RealPatientPassword!2026",
        firstName: "Real",
        lastName: "Patient",
        phone: `+336${String(Math.floor(10000000 + Math.random() * 89999999))}`,
        preferredLocale: "en",
        countryCode: "FR",
      },
    });
    expect(regRes.statusCode).toBe(201);
    const regJson = regRes.json<{ accessToken: string; user: { id: string } }>();
    realPatientId = regJson.user.id;
    realPatientToken = regJson.accessToken;
    createdUserIds.push(realPatientId);
  });

  afterAll(async () => {
    await app.close();

    // Surgically delete ONLY the synthetic users created by this test suite
    if (createdUserIds.length > 0) {
      const pool = new pg.Pool({ connectionString: env.DATABASE_MIGRATOR_URL });
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)");
        await client.query("SELECT set_config('app.actor_role', 'SUPER_ADMIN', true)");

        // Find any test patients linked to our synthetic admin or explicitly tracked
        const extra = await client.query<{ id: string }>(
          `SELECT id FROM users WHERE id = ANY($1::uuid[]) OR email_normalized LIKE $2`,
          [createdUserIds, `test-patient-${adminUserId.slice(0, 8)}-%@test.selectyourclinic.local`],
        );
        const ids = Array.from(new Set([...createdUserIds, ...extra.rows.map((r) => r.id)]));

        await client.query("DELETE FROM user_sessions WHERE user_id = ANY($1::uuid[]) OR impersonated_by_admin_id = ANY($1::uuid[])", [ids]);
        await client.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [ids]);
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

  it("1. Rejects unauthenticated, PATIENT, and CLINIC_ADMIN callers on all /admin/test-patient/* endpoints", async () => {
    const endpoints: Array<{ method: "GET" | "POST"; url: string }> = [
      { method: "GET", url: "/api/v1/admin/test-patient/status" },
      { method: "POST", url: "/api/v1/admin/test-patient/session" },
      { method: "POST", url: "/api/v1/admin/test-patient/reset" },
    ];

    for (const ep of endpoints) {
      const baseHeaders = ep.method === "POST"
        ? { origin, "x-syc-csrf": "1" }
        : { origin };
      const payload = ep.method === "POST" ? {} : undefined;

      // Unauthenticated -> 401
      const unauth = await app.inject({
        method: ep.method,
        url: ep.url,
        headers: baseHeaders,
        ...(payload ? { payload } : {}),
      });
      expect(unauth.statusCode).toBe(401);

      // Regular PATIENT -> 403
      const patientRes = await app.inject({
        method: ep.method,
        url: ep.url,
        headers: { authorization: `Bearer ${realPatientToken}`, ...baseHeaders },
        ...(payload ? { payload } : {}),
      });
      expect(patientRes.statusCode).toBe(403);

      // CLINIC_ADMIN -> 403
      const clinicRes = await app.inject({
        method: ep.method,
        url: ep.url,
        headers: { authorization: `Bearer ${clinicAdminToken}`, ...baseHeaders },
        ...(payload ? { payload } : {}),
      });
      expect(clinicRes.statusCode).toBe(403);
    }

    // POST /exit without a valid HttpOnly admin return cookie -> 403
    const exitNoCookie = await app.inject({
      method: "POST",
      url: "/api/v1/admin/test-patient/exit",
      headers: { origin, "x-syc-csrf": "1" },
    });
    expect(exitNoCookie.statusCode).toBe(403);
  });

  it("2. Strictly blocks impersonation of any real patient account (is_test_account = false) with 403", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/admin/test-patient/session",
      headers: {
        authorization: `Bearer ${adminToken}`,
        origin,
        "x-syc-csrf": "1",
      },
      payload: {
        targetUserId: realPatientId,
      },
    });
    expect(res.statusCode).toBe(403);
    const body = res.json<{ code?: string; detail?: string }>();
    expect(body.code).toBe("REAL_PATIENT_IMPERSONATION_FORBIDDEN");
  });

  it("3. Runs full patient journey (Vault, Onboarding, Match Reveal, Chat), isolates from clinic queues & admin KPIs, survives Delete Account, and exits cleanly back to Admin", async () => {
    // Baseline admin overview count before starting test mode
    const beforeOverview = await app.inject({
      method: "GET",
      url: "/api/v1/admin/overview",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(beforeOverview.statusCode).toBe(200);
    const baselinePatients = beforeOverview.json<{ totalPatients: number }>().totalPatients;

    // A. Start Test Patient session
    const startRes = await app.inject({
      method: "POST",
      url: "/api/v1/admin/test-patient/session",
      headers: {
        authorization: `Bearer ${adminToken}`,
        origin,
        "x-syc-csrf": "1",
      },
      payload: { redirectTo: "/discover" },
    });
    expect(startRes.statusCode).toBe(200);
    const startJson = startRes.json<{
      accessToken: string;
      redirectTo: string;
      user: {
        id: string;
        role: string;
        isAdminPreview: boolean;
        caseReference: string | null;
      };
    }>();

    const testPatientId = startJson.user.id;
    createdUserIds.push(testPatientId);
    const testPatientToken = startJson.accessToken;
    expect(startJson.redirectTo).toBe("/discover");
    expect(startJson.user.role).toBe("PATIENT");
    expect(startJson.user.isAdminPreview).toBe(true);
    expect(startJson.user.caseReference).toMatch(/^SYCT-/);

    // Capture preserved HttpOnly admin return cookie + session cookies
    const sessionCookies = extractCookies(startRes);
    const returnCookieName = Object.keys(sessionCookies).find((k) => k.endsWith("syc_admin_return"));
    expect(returnCookieName).toBeTruthy();
    expect(sessionCookies["syc_has_admin_return"]).toBe("1");

    // Verify /auth/me reflects test mode cleanly without exposing admin secrets
    const meRes = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${testPatientToken}` },
    });
    expect(meRes.statusCode).toBe(200);
    const meJson = meRes.json<{
      id: string;
      role: string;
      isAdminPreview: boolean;
      caseReference: string;
    }>();
    expect(meJson.id).toBe(testPatientId);
    expect(meJson.role).toBe("PATIENT");
    expect(meJson.isAdminPreview).toBe(true);
    expect(meJson.caseReference).toMatch(/^SYCT-/);

    // B. Upload a dental photo to Medical Vault under FORCE ROW LEVEL SECURITY
    const jpegBuf = await sharp({
      create: { width: 100, height: 80, channels: 3, background: { r: 235, g: 230, b: 220 } },
    })
      .jpeg({ quality: 80 })
      .toBuffer();
    const multipart = buildMultipartBody("file", "front-smile.jpg", "image/jpeg", jpegBuf);

    const uploadRes = await app.inject({
      method: "POST",
      url: "/api/v1/patients/me/medical-files?dentalAngle=FRONT_SMILE",
      headers: {
        authorization: `Bearer ${testPatientToken}`,
        "content-type": multipart.contentType,
      },
      payload: multipart.body,
    });
    expect(uploadRes.statusCode).toBe(201);
    expect(uploadRes.json<{ scanStatus: string }>().scanStatus).toBe("CLEAN");

    // C. Submit Onboarding qualification & discover matches
    const qualRes = await app.inject({
      method: "POST",
      url: "/api/v1/patients/me/qualifications",
      headers: {
        authorization: `Bearer ${testPatientToken}`,
        origin,
      },
      payload: {
        step1TreatmentIntent: "IMPLANTS",
        step2Priorities: ["QUALITY", "AFTERCARE"],
        step3PreferredTimeline: "WITHIN_3_MONTHS",
        step4Availability: { language: "en", caseNote: "Test mode onboarding check" },
      },
    });
    expect(qualRes.statusCode).toBe(201);

    const matchRes = await app.inject({
      method: "POST",
      url: "/api/v1/matches/discover",
      headers: {
        authorization: `Bearer ${testPatientToken}`,
        origin,
      },
      payload: { limit: 3 },
    });
    expect(matchRes.statusCode).toBe(200);
    const matchesData = matchRes.json<{ items: Array<{ id: string; clinicId: string }> }>();
    expect(matchesData.items.length).toBeGreaterThan(0);

    // D. Open Consultant Chat & send a message
    const threadRes = await app.inject({
      method: "GET",
      url: "/api/v1/consultant-chat/thread",
      headers: { authorization: `Bearer ${testPatientToken}` },
    });
    expect(threadRes.statusCode).toBe(200);
    expect(threadRes.json<{ anonymizedCaseCode: string }>().anonymizedCaseCode).toMatch(/^SYCT-/);

    const msgRes = await app.inject({
      method: "POST",
      url: "/api/v1/consultant-chat/messages",
      headers: {
        authorization: `Bearer ${testPatientToken}`,
        origin,
      },
      payload: { body: "Hello from Admin Test Mode" },
    });
    expect(msgRes.statusCode).toBe(201);

    // E. Verify Production Data Isolation:
    // 1. Admin overview totalPatients did NOT increment for is_test_account = true
    const afterOverview = await app.inject({
      method: "GET",
      url: "/api/v1/admin/overview",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(afterOverview.statusCode).toBe(200);
    expect(afterOverview.json<{ totalPatients: number }>().totalPatients).toBe(baselinePatients);

    // 2. Real partner clinic queue excludes all matches belonging to test patients
    const clinicQueueRes = await app.inject({
      method: "GET",
      url: "/api/v1/clinic-portal/matches",
      headers: { authorization: `Bearer ${clinicAdminToken}` },
    });
    expect(clinicQueueRes.statusCode).toBe(200);
    const clinicQueue = clinicQueueRes.json<{ items: Array<{ id: string }> }>().items;
    const testMatchIds = new Set(matchesData.items.map((m) => m.id));
    for (const item of clinicQueue) {
      expect(testMatchIds.has(item.id)).toBe(false);
    }

    // F. Reset Test Patient from within active test mode session
    const resetRes = await app.inject({
      method: "POST",
      url: "/api/v1/admin/test-patient/reset",
      headers: {
        authorization: `Bearer ${testPatientToken}`,
        origin,
        "x-syc-csrf": "1",
        cookie: formatCookieHeader(sessionCookies),
      },
    });
    expect(resetRes.statusCode).toBe(200);
    const resetJson = resetRes.json<{
      reset: boolean;
      testPatient: { journeyStage: string; vaultFilesCount: number; matchesCount: number };
    }>();
    expect(resetJson.reset).toBe(true);
    expect(resetJson.testPatient.journeyStage).toBe("NEW");
    expect(resetJson.testPatient.vaultFilesCount).toBe(0);
    expect(resetJson.testPatient.matchesCount).toBe(0);

    // G. Test Delete Account (crypto-shredding) on the test patient
    const forgetRes = await app.inject({
      method: "DELETE",
      url: "/api/v1/patients/me/forget",
      headers: {
        authorization: `Bearer ${testPatientToken}`,
        origin,
        cookie: formatCookieHeader(sessionCookies),
      },
      payload: {
        confirmErase: "ERASE_MY_MEDICAL_DATA",
      },
    });
    expect(forgetRes.statusCode).toBe(200);

    // Verify test patient is now deactivated in DB
    const testUserRow = await withDbContext({ role: "PLATFORM_ADMIN" }, async (tx) => {
      const [u] = await tx
        .select({ isActive: users.isActive })
        .from(users)
        .where(eq(users.id, testPatientId))
        .limit(1);
      return u;
    });
    expect(testUserRow?.isActive).toBe(false);

    // H. Exit Test Mode AFTER Delete Account using ONLY the preserved HttpOnly admin return cookie!
    const exitRes = await app.inject({
      method: "POST",
      url: "/api/v1/admin/test-patient/exit",
      headers: {
        origin,
        "x-syc-csrf": "1",
        cookie: `${returnCookieName}=${sessionCookies[returnCookieName!]}; syc_has_admin_return=1`,
      },
    });
    expect(exitRes.statusCode).toBe(200);
    const exitJson = exitRes.json<{
      accessToken: string;
      redirectTo: string;
      user: { id: string; role: string; isAdminPreview: boolean };
    }>();
    expect(exitJson.redirectTo).toBe("/admin/patient-preview");
    expect(exitJson.user.id).toBe(adminUserId);
    expect(exitJson.user.role).toBe("SUPER_ADMIN");
    expect(exitJson.user.isAdminPreview).toBe(false);

    // Confirm restored admin JWT immediately works on /admin/test-patient/status
    // (shredded test patient has email scrubbed by GDPR erasure, so status cleanly reports null -> ready to spawn fresh)
    const statusAfterDelete = await app.inject({
      method: "GET",
      url: "/api/v1/admin/test-patient/status",
      headers: { authorization: `Bearer ${exitJson.accessToken}` },
    });
    expect(statusAfterDelete.statusCode).toBe(200);
    expect(statusAfterDelete.json<{ testPatient: unknown }>().testPatient).toBeNull();
  });
});
