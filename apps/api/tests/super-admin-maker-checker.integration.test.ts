import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { getEnv } from "../src/config/env.js";
import { closeAppPool, withDbContext } from "../src/db/client.js";
import {
  auditLogs,
  clinics,
  creditLedger,
  pendingAdminActions,
  users,
} from "../src/db/schema.js";
import { closeValkey } from "../src/infra/valkey.js";
import { hashPassword } from "../src/security/auth/password.js";
import { generateCurrentTotp } from "../src/security/auth/totp.js";
import { computeBlindIndex } from "../src/security/crypto/index.js";
import type { StorageProvider } from "../src/storage/storage-provider.js";

function createInMemoryStorage(): StorageProvider {
  const objects = new Map<string, Buffer>();
  return {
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
  const boundary = `----SycSuperAdminBoundary${randomUUID().replace(/-/g, "")}`;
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

describe("SUPER_ADMIN Exclusivity, Target Shield & Maker-Checker Security Suite", () => {
  let app: FastifyInstance;
  const env = getEnv();
  const origin = env.CORS_ALLOWED_ORIGINS[0] || "http://localhost:3000";

  const createdUserIds: string[] = [];
  const createdApprovalIds: string[] = [];
  let createdClinicId: string | null = null;

  let superAdminId: string;
  let superAdminToken: string;
  let regularAdminId: string;
  let regularAdminToken: string;
  let targetPatientId: string;

  async function loginWithMfa(email: string, password: string): Promise<string> {
    const loginRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { origin },
      payload: { email, password },
    });
    expect(loginRes.statusCode).toBe(200);
    const { accessToken } = loginRes.json<{ accessToken: string }>();

    const setupRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/mfa/setup",
      headers: { authorization: `Bearer ${accessToken}`, origin },
    });
    expect(setupRes.statusCode).toBe(200);
    const { secretBase32 } = setupRes.json<{ secretBase32: string }>();

    const verifyRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/mfa/verify",
      headers: { authorization: `Bearer ${accessToken}`, origin },
      payload: { code: generateCurrentTotp(secretBase32) },
    });
    expect(verifyRes.statusCode).toBe(200);
    return verifyRes.json<{ accessToken: string }>().accessToken;
  }

  beforeAll(async () => {
    app = await buildApp({
      storage: createInMemoryStorage(),
      env: { ...env, SUPER_ADMIN_EMAIL: "" },
    });
    await app.ready();

    const password = "SuperSecurePassword!2026";
    const passHash = await hashPassword(password);

    superAdminId = randomUUID();
    regularAdminId = randomUUID();
    createdUserIds.push(superAdminId, regularAdminId);

    const superEmail = `sec-super-${randomUUID()}@selectyourclinic.local`;
    const adminEmail = `sec-admin-${randomUUID()}@selectyourclinic.local`;

    await withDbContext(
      { userId: superAdminId, role: "SUPER_ADMIN" },
      async (tx) => {
        await tx.insert(users).values([
          {
            id: superAdminId,
            emailNormalized: superEmail,
            emailBlindIdx: computeBlindIndex(superEmail, env.SYC_BLIND_INDEX_PEPPER_HEX),
            passwordHash: passHash,
            role: "SUPER_ADMIN",
            isActive: true,
            isTestAccount: false,
          },
          {
            id: regularAdminId,
            emailNormalized: adminEmail,
            emailBlindIdx: computeBlindIndex(adminEmail, env.SYC_BLIND_INDEX_PEPPER_HEX),
            passwordHash: passHash,
            role: "PLATFORM_ADMIN",
            isActive: true,
            isTestAccount: false,
          },
        ]);

        // Create a dedicated synthetic clinic for mutation & credit tests
        const [clinic] = await tx
          .insert(clinics)
          .values({
            slug: `sec-mc-clinic-${randomUUID().slice(0, 8)}`,
            name: "Security Test Dental Clinic",
            legalName: "Security Test Dental Clinic Ltd.",
            countryCode: "TR",
            city: "Istanbul",
            district: "Sisli",
            languagesSpoken: ["en"],
            aftercarePolicy: "Standard remote follow-up",
            verificationStatus: "PENDING",
          })
          .returning({ id: clinics.id });
        createdClinicId = clinic!.id;
      },
    );

    superAdminToken = await loginWithMfa(superEmail, password);
    regularAdminToken = await loginWithMfa(adminEmail, password);

    // Register a regular patient target
    const patientEmail = `sec-patient-${randomUUID()}@patient.local`;
    const regRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      payload: {
        email: patientEmail,
        password: "PatientPassword!2026",
        firstName: "Sec",
        lastName: "Patient",
        phone: `+336${String(Math.floor(10000000 + Math.random() * 89999999))}`,
        preferredLocale: "en",
        countryCode: "FR",
      },
    });
    expect(regRes.statusCode).toBe(201);
    targetPatientId = regRes.json<{ user: { id: string } }>().user.id;
    createdUserIds.push(targetPatientId);
  });

  afterAll(async () => {
    await app.close();

    const pool = new pg.Pool({ connectionString: env.DATABASE_MIGRATOR_URL });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)");
      await client.query("SELECT set_config('app.actor_role', 'SUPER_ADMIN', true)");

      if (createdApprovalIds.length > 0) {
        await client.query(
          "DELETE FROM pending_admin_actions WHERE id = ANY($1::uuid[])",
          [createdApprovalIds],
        );
      }
      await client.query(
        "DELETE FROM pending_admin_actions WHERE requested_by_admin_id = ANY($1::uuid[])",
        [createdUserIds],
      );

      if (createdClinicId) {
        await client.query("ALTER TABLE credit_ledger DISABLE ROW LEVEL SECURITY");
        await client.query("ALTER TABLE credit_ledger DISABLE TRIGGER trg_credit_ledger_immutable");
        try {
          await client.query("DELETE FROM credit_ledger WHERE clinic_id = $1", [createdClinicId]);
        } finally {
          await client.query("ALTER TABLE credit_ledger ENABLE TRIGGER trg_credit_ledger_immutable");
          await client.query("ALTER TABLE credit_ledger ENABLE ROW LEVEL SECURITY");
        }
        await client.query("DELETE FROM clinics WHERE id = $1", [createdClinicId]);
      }

      await client.query(
        "DELETE FROM user_sessions WHERE user_id = ANY($1::uuid[]) OR impersonated_by_admin_id = ANY($1::uuid[])",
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

    await closeAppPool();
    await closeValkey();
  });

  it("1. Prevents creating or promoting a second SUPER_ADMIN via API or direct SQL", async () => {
    // A. Via API (even as SUPER_ADMIN) -> rejected (400 schema or 403 exclusivity)
    const apiPromoteRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/admin/users/${regularAdminId}/role`,
      headers: { authorization: `Bearer ${superAdminToken}`, origin },
      payload: { role: "SUPER_ADMIN" },
    });
    expect([400, 403]).toContain(apiPromoteRes.statusCode);

    // B. Direct SQL INSERT of a second SUPER_ADMIN even WITH app.actor_role='SUPER_ADMIN'
    //    must fail on unique index `uq_single_super_admin` (23505)
    const secondEmail = `sec-super-2-${randomUUID()}@selectyourclinic.local`;
    await expect(
      withDbContext({ userId: superAdminId, role: "SUPER_ADMIN" }, async (tx) => {
        await tx.insert(users).values({
          emailNormalized: secondEmail,
          emailBlindIdx: computeBlindIndex(secondEmail, env.SYC_BLIND_INDEX_PEPPER_HEX),
          passwordHash: "dummy",
          role: "SUPER_ADMIN",
          isActive: true,
        });
      }),
    ).rejects.toThrow();

    // C. Direct SQL UPDATE promoting regularAdminId to SUPER_ADMIN without SUPER_ADMIN actor_role
    //    must fail on trigger `trg_protect_super_admin_user` (42501)
    await expect(
      withDbContext({ userId: regularAdminId, role: "PLATFORM_ADMIN" }, async (tx) => {
        await tx
          .update(users)
          .set({ role: "SUPER_ADMIN" })
          .where(eq(users.id, regularAdminId));
      }),
    ).rejects.toThrow();
  });

  it("2. Blocks regular ADMIN from targeting SUPER_ADMIN (403 + CRITICAL audit log + DB trigger + hidden from list)", async () => {
    // A. Hidden from regular ADMIN user list
    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/admin/users?limit=200",
      headers: { authorization: `Bearer ${regularAdminToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    const listedIds = listRes.json<{ items: Array<{ id: string }> }>().items.map((u) => u.id);
    expect(listedIds).not.toContain(superAdminId);

    // B. Attempt to suspend SUPER_ADMIN -> 403 SUPER_ADMIN_TARGET_FORBIDDEN
    const suspendRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/admin/users/${superAdminId}/status`,
      headers: { authorization: `Bearer ${regularAdminToken}`, origin },
      payload: { isActive: false },
    });
    expect(suspendRes.statusCode).toBe(403);
    expect(suspendRes.json<{ code: string }>().code).toBe("SUPER_ADMIN_TARGET_FORBIDDEN");

    // C. Attempt to demote SUPER_ADMIN -> 403
    const roleRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/admin/users/${superAdminId}/role`,
      headers: { authorization: `Bearer ${regularAdminToken}`, origin },
      payload: { role: "PATIENT" },
    });
    expect(roleRes.statusCode).toBe(403);

    // D. Attempt to revoke SUPER_ADMIN sessions -> 403
    const revokeRes = await app.inject({
      method: "POST",
      url: `/api/v1/admin/users/${superAdminId}/revoke-sessions`,
      headers: { authorization: `Bearer ${regularAdminToken}`, origin },
    });
    expect(revokeRes.statusCode).toBe(403);

    // E. Verify CRITICAL audit log was persisted
    const critLogs = await withDbContext(
      { userId: superAdminId, role: "SUPER_ADMIN" },
      async (tx) =>
        tx
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.actorUserId, regularAdminId),
              eq(auditLogs.action, "UNAUTHORIZED_SUPER_ADMIN_TARGET_ATTEMPT"),
              eq(auditLogs.resourceId, superAdminId),
            ),
          )
          .orderBy(desc(auditLogs.createdAt))
          .limit(5),
    );
    expect(critLogs.length).toBeGreaterThanOrEqual(3);
    expect((critLogs[0]?.metadata as Record<string, unknown>)?.severity).toBe("CRITICAL");

    // F. Direct SQL UPDATE/DELETE on SUPER_ADMIN from PLATFORM_ADMIN context -> blocked by trigger
    await expect(
      withDbContext({ userId: regularAdminId, role: "PLATFORM_ADMIN" }, async (tx) => {
        await tx
          .update(users)
          .set({ isActive: false })
          .where(eq(users.id, superAdminId));
      }),
    ).rejects.toThrow();

    await expect(
      withDbContext({ userId: regularAdminId, role: "PLATFORM_ADMIN" }, async (tx) => {
        await tx.delete(users).where(eq(users.id, superAdminId));
      }),
    ).rejects.toThrow();
  });

  it("3. Intercepts regular ADMIN writes -> 202 pending_approval, DB unchanged, creates PENDING row", async () => {
    // A. Clinic verification PATCH -> 202
    const verRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/admin/clinics/${createdClinicId}/verification`,
      headers: { authorization: `Bearer ${regularAdminToken}`, origin },
      payload: { verificationStatus: "VERIFIED" },
    });
    expect(verRes.statusCode).toBe(202);
    const verJson = verRes.json<{ status: string; approvalId: string }>();
    expect(verJson.status).toBe("pending_approval");
    expect(verJson.approvalId).toBeTruthy();
    createdApprovalIds.push(verJson.approvalId);

    // B. Clinic credits POST -> 202
    const credRes = await app.inject({
      method: "POST",
      url: `/api/v1/admin/clinics/${createdClinicId}/credits`,
      headers: { authorization: `Bearer ${regularAdminToken}`, origin },
      payload: { delta: 25, note: "Test pending credit grant" },
    });
    expect(credRes.statusCode).toBe(202);
    const credJson = credRes.json<{ status: string; approvalId: string }>();
    expect(credJson.status).toBe("pending_approval");
    createdApprovalIds.push(credJson.approvalId);

    // C. User status PATCH -> 202
    const userRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/admin/users/${targetPatientId}/status`,
      headers: { authorization: `Bearer ${regularAdminToken}`, origin },
      payload: { isActive: false },
    });
    expect(userRes.statusCode).toBe(202);
    const userJson = userRes.json<{ status: string; approvalId: string }>();
    expect(userJson.status).toBe("pending_approval");
    createdApprovalIds.push(userJson.approvalId);

    // Confirm production DB is 100% UNCHANGED
    const state = await withDbContext(
      { userId: superAdminId, role: "SUPER_ADMIN" },
      async (tx) => {
        const [c] = await tx
          .select({ verificationStatus: clinics.verificationStatus })
          .from(clinics)
          .where(eq(clinics.id, createdClinicId!));
        const ledger = await tx
          .select()
          .from(creditLedger)
          .where(eq(creditLedger.clinicId, createdClinicId!));
        const [p] = await tx
          .select({ isActive: users.isActive })
          .from(users)
          .where(eq(users.id, targetPatientId));
        const [pending] = await tx
          .select({ status: pendingAdminActions.status })
          .from(pendingAdminActions)
          .where(eq(pendingAdminActions.id, verJson.approvalId));
        return { c, ledger, p, pending };
      },
    );

    expect(state.c?.verificationStatus).toBe("PENDING");
    expect(state.ledger.length).toBe(0);
    expect(state.p?.isActive).toBe(true);
    expect(state.pending?.status).toBe("PENDING");
  });

  it("4. Blocks regular ADMIN from /super-admin/approvals, self-approval, /audit-logs, and /test-patient", async () => {
    const approvalId = createdApprovalIds[0]!;

    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/super-admin/approvals",
      headers: { authorization: `Bearer ${regularAdminToken}` },
    });
    expect(listRes.statusCode).toBe(403);

    const selfApproveRes = await app.inject({
      method: "POST",
      url: `/api/v1/super-admin/approvals/${approvalId}/approve`,
      headers: {
        authorization: `Bearer ${regularAdminToken}`,
        origin,
        "x-syc-csrf": "1",
      },
    });
    expect(selfApproveRes.statusCode).toBe(403);

    const auditRes = await app.inject({
      method: "GET",
      url: "/api/v1/admin/audit-logs",
      headers: { authorization: `Bearer ${regularAdminToken}` },
    });
    expect(auditRes.statusCode).toBe(403);

    const testModeRes = await app.inject({
      method: "GET",
      url: "/api/v1/admin/test-patient/status",
      headers: { authorization: `Bearer ${regularAdminToken}` },
    });
    expect(testModeRes.statusCode).toBe(403);
  });

  it("5. SUPER_ADMIN approves pending action atomically once; replay returns 409; reject works cleanly", async () => {
    const verifyApprovalId = createdApprovalIds[0]!;
    const creditApprovalId = createdApprovalIds[1]!;
    const userApprovalId = createdApprovalIds[2]!;

    // Approve clinic verification
    const approve1 = await app.inject({
      method: "POST",
      url: `/api/v1/super-admin/approvals/${verifyApprovalId}/approve`,
      headers: {
        authorization: `Bearer ${superAdminToken}`,
        origin,
        "x-syc-csrf": "1",
      },
    });
    expect(approve1.statusCode).toBe(200);
    expect(approve1.json<{ status: string }>().status).toBe("APPROVED");

    // Re-submitting the SAME approval ID -> 409 Conflict (anti-replay)
    const replay = await app.inject({
      method: "POST",
      url: `/api/v1/super-admin/approvals/${verifyApprovalId}/approve`,
      headers: {
        authorization: `Bearer ${superAdminToken}`,
        origin,
        "x-syc-csrf": "1",
      },
    });
    expect(replay.statusCode).toBe(409);

    // Approve credit grant (+25)
    const approve2 = await app.inject({
      method: "POST",
      url: `/api/v1/super-admin/approvals/${creditApprovalId}/approve`,
      headers: {
        authorization: `Bearer ${superAdminToken}`,
        origin,
        "x-syc-csrf": "1",
      },
    });
    expect(approve2.statusCode).toBe(200);

    // Reject user suspension
    const rejectRes = await app.inject({
      method: "POST",
      url: `/api/v1/super-admin/approvals/${userApprovalId}/reject`,
      headers: {
        authorization: `Bearer ${superAdminToken}`,
        origin,
        "x-syc-csrf": "1",
      },
      payload: { reason: "Patient account should remain active" },
    });
    expect(rejectRes.statusCode).toBe(200);
    expect(rejectRes.json<{ status: string }>().status).toBe("REJECTED");

    // Confirm DB reflects approved actions and NOT rejected action
    const after = await withDbContext(
      { userId: superAdminId, role: "SUPER_ADMIN" },
      async (tx) => {
        const [c] = await tx
          .select({ verificationStatus: clinics.verificationStatus })
          .from(clinics)
          .where(eq(clinics.id, createdClinicId!));
        const ledger = await tx
          .select({ balanceAfter: creditLedger.balanceAfter })
          .from(creditLedger)
          .where(eq(creditLedger.clinicId, createdClinicId!));
        const [p] = await tx
          .select({ isActive: users.isActive })
          .from(users)
          .where(eq(users.id, targetPatientId));
        return { c, ledger, p };
      },
    );

    expect(after.c?.verificationStatus).toBe("VERIFIED");
    expect(after.ledger.length).toBe(1);
    expect(after.ledger[0]?.balanceAfter).toBe(25);
    expect(after.p?.isActive).toBe(true);
  });

  it("6. Preserves Vault upload, Delete Account (crypto-shredding), and Patient Test Mode for SUPER_ADMIN", async () => {
    const startRes = await app.inject({
      method: "POST",
      url: "/api/v1/admin/test-patient/session",
      headers: {
        authorization: `Bearer ${superAdminToken}`,
        origin,
        "x-syc-csrf": "1",
      },
      payload: { redirectTo: "/vault" },
    });
    expect(startRes.statusCode).toBe(200);
    const startJson = startRes.json<{
      accessToken: string;
      user: { id: string; isAdminPreview: boolean };
    }>();
    createdUserIds.push(startJson.user.id);
    expect(startJson.user.isAdminPreview).toBe(true);

    const cookies = extractCookies(startRes);
    const returnCookieName = Object.keys(cookies).find((k) => k.endsWith("syc_admin_return"))!;
    expect(returnCookieName).toBeTruthy();

    // Upload JPEG to Medical Vault under FORCE RLS
    const jpegBuf = await sharp({
      create: { width: 80, height: 80, channels: 3, background: { r: 230, g: 225, b: 215 } },
    })
      .jpeg({ quality: 80 })
      .toBuffer();
    const multipart = buildMultipartBody("file", "vault-check.jpg", "image/jpeg", jpegBuf);

    const uploadRes = await app.inject({
      method: "POST",
      url: "/api/v1/patients/me/medical-files?dentalAngle=FRONT_SMILE",
      headers: {
        authorization: `Bearer ${startJson.accessToken}`,
        "content-type": multipart.contentType,
      },
      payload: multipart.body,
    });
    expect(uploadRes.statusCode).toBe(201);
    expect(uploadRes.json<{ scanStatus: string }>().scanStatus).toBe("CLEAN");

    // Delete Account (crypto-shredding)
    const forgetRes = await app.inject({
      method: "DELETE",
      url: "/api/v1/patients/me/forget",
      headers: {
        authorization: `Bearer ${startJson.accessToken}`,
        origin,
      },
      payload: { confirmErase: "ERASE_MY_MEDICAL_DATA" },
    });
    expect(forgetRes.statusCode).toBe(200);

    // Exit back to SUPER_ADMIN cleanly without re-login
    const exitRes = await app.inject({
      method: "POST",
      url: "/api/v1/admin/test-patient/exit",
      headers: {
        origin,
        "x-syc-csrf": "1",
        cookie: `${returnCookieName}=${cookies[returnCookieName]}; syc_has_admin_return=1`,
      },
    });
    expect(exitRes.statusCode).toBe(200);
    expect(exitRes.json<{ user: { role: string } }>().user.role).toBe("SUPER_ADMIN");
  });
});
