import { generateKeyPairSync, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { getEnv } from "../src/config/env.js";
import { closeAppPool, withDbContext } from "../src/db/client.js";
import { clinics, users } from "../src/db/schema.js";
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

describe("Admin My Requests & Two-Way Notification System", () => {
  let app: FastifyInstance;
  const baseEnv = getEnv();
  const origin = baseEnv.CORS_ALLOWED_ORIGINS[0] || "http://localhost:3000";

  const createdUserIds: string[] = [];
  const createdApprovalIds: string[] = [];
  let createdClinicId: string | null = null;

  let superAdminId: string;
  let superAdminToken: string;
  let adminAId: string;
  let adminAToken: string;
  let adminBId: string;
  let adminBToken: string;
  let approvalId: string;

  beforeAll(async () => {
    const keys = generateTestEd25519Keys();
    const testEnv = {
      ...baseEnv,
      SUPER_ADMIN_EMAIL: "",
      JWT_KID: "syc-notif-test-kid",
      JWT_ED25519_PRIVATE_KEY_B64: keys.privateKeyB64,
      JWT_ED25519_PUBLIC_KEY_B64: keys.publicKeyB64,
    };

    app = await buildApp({ env: testEnv });
    await app.ready();

    const jwtService = new EdDsaJwtService(testEnv);

    const [sup] = await withDbContext(
      { userId: "00000000-0000-4000-8000-000000000000", role: "SUPER_ADMIN" },
      async (tx) =>
        tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.role, "SUPER_ADMIN"))
          .limit(1),
    );
    superAdminId = sup!.id;
    superAdminToken = await jwtService.signAccessToken({
      sub: superAdminId,
      role: "SUPER_ADMIN",
      cid: null,
      mfa: true,
      sid: randomUUID(),
    });

    adminAId = randomUUID();
    adminBId = randomUUID();
    createdUserIds.push(adminAId, adminBId);

    const emailA = `notif-admin-a-${randomUUID()}@selectyourclinic.local`;
    const emailB = `notif-admin-b-${randomUUID()}@selectyourclinic.local`;
    const passHash = await hashPassword("NotifAdminPass!2026");

    await withDbContext(
      { userId: superAdminId, role: "SUPER_ADMIN" },
      async (tx) => {
        await tx.insert(users).values([
          {
            id: adminAId,
            emailNormalized: emailA,
            emailBlindIdx: computeBlindIndex(emailA, baseEnv.SYC_BLIND_INDEX_PEPPER_HEX),
            passwordHash: passHash,
            role: "PLATFORM_ADMIN",
            isActive: true,
          },
          {
            id: adminBId,
            emailNormalized: emailB,
            emailBlindIdx: computeBlindIndex(emailB, baseEnv.SYC_BLIND_INDEX_PEPPER_HEX),
            passwordHash: passHash,
            role: "PLATFORM_ADMIN",
            isActive: true,
          },
        ]);

        const [clinic] = await tx
          .insert(clinics)
          .values({
            slug: `notif-test-clinic-${randomUUID().slice(0, 8)}`,
            name: "Notification Test Clinic",
            legalName: "Notification Test Clinic Ltd.",
            countryCode: "TR",
            city: "Istanbul",
            district: "Besiktas",
            languagesSpoken: ["en"],
            aftercarePolicy: "Standard aftercare",
            verificationStatus: "PENDING",
          })
          .returning({ id: clinics.id });
        createdClinicId = clinic!.id;
      },
    );

    adminAToken = await jwtService.signAccessToken({
      sub: adminAId,
      role: "PLATFORM_ADMIN",
      cid: null,
      mfa: true,
      sid: randomUUID(),
    });
    adminBToken = await jwtService.signAccessToken({
      sub: adminBId,
      role: "PLATFORM_ADMIN",
      cid: null,
      mfa: true,
      sid: randomUUID(),
    });
  });

  afterAll(async () => {
    await app.close();

    const pool = new pg.Pool({ connectionString: baseEnv.DATABASE_MIGRATOR_URL });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)");
      await client.query("SELECT set_config('app.actor_role', 'SUPER_ADMIN', true)");

      if (createdApprovalIds.length > 0) {
        await client.query(
          "DELETE FROM admin_notifications WHERE related_approval_id = ANY($1::uuid[])",
          [createdApprovalIds],
        );
        await client.query(
          "DELETE FROM pending_admin_actions WHERE id = ANY($1::uuid[])",
          [createdApprovalIds],
        );
      }
      await client.query(
        "DELETE FROM admin_notifications WHERE recipient_user_id = ANY($1::uuid[])",
        [createdUserIds],
      );
      await client.query(
        "DELETE FROM pending_admin_actions WHERE requested_by_admin_id = ANY($1::uuid[])",
        [createdUserIds],
      );
      if (createdClinicId) {
        await client.query("DELETE FROM clinics WHERE id = $1", [createdClinicId]);
      }
      await client.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [createdUserIds]);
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

  it("1. Submitting a change as ADMIN A notifies SUPER_ADMIN and increments pendingApprovalsCount", async () => {
    const beforeSuper = await app.inject({
      method: "GET",
      url: "/api/v1/admin/notifications",
      headers: { authorization: `Bearer ${superAdminToken}` },
    });
    expect(beforeSuper.statusCode).toBe(200);
    const baselinePending = beforeSuper.json<{ pendingApprovalsCount: number }>().pendingApprovalsCount;

    const queueRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/admin/clinics/${createdClinicId}/verification`,
      headers: { authorization: `Bearer ${adminAToken}`, origin },
      payload: { verificationStatus: "VERIFIED" },
    });
    expect(queueRes.statusCode).toBe(202);
    approvalId = queueRes.json<{ approvalId: string }>().approvalId;
    createdApprovalIds.push(approvalId);

    const afterSuper = await app.inject({
      method: "GET",
      url: "/api/v1/admin/notifications",
      headers: { authorization: `Bearer ${superAdminToken}` },
    });
    expect(afterSuper.statusCode).toBe(200);
    const afterJson = afterSuper.json<{
      unreadCount: number;
      pendingApprovalsCount: number;
      items: Array<{ id: string; type: string; relatedApprovalId: string | null; readAt: string | null }>;
    }>();

    expect(afterJson.pendingApprovalsCount).toBe(baselinePending + 1);
    const matchingNotif = afterJson.items.find(
      (n) => n.relatedApprovalId === approvalId && n.type === "APPROVAL_REQUESTED",
    );
    expect(matchingNotif).toBeTruthy();
    expect(matchingNotif?.readAt).toBeNull();
  });

  it("2. Rejecting with a reason notifies ADMIN A and exposes Rejected + exact reason on /admin/my-requests", async () => {
    const rejectRes = await app.inject({
      method: "POST",
      url: `/api/v1/super-admin/approvals/${approvalId}/reject`,
      headers: {
        authorization: `Bearer ${superAdminToken}`,
        origin,
        "x-syc-csrf": "1",
      },
      payload: { reason: "Needs contract verification" },
    });
    expect(rejectRes.statusCode).toBe(200);

    // ADMIN A receives unread REQUEST_REJECTED notification with exact reason
    const notifA = await app.inject({
      method: "GET",
      url: "/api/v1/admin/notifications",
      headers: { authorization: `Bearer ${adminAToken}` },
    });
    expect(notifA.statusCode).toBe(200);
    const notifAJson = notifA.json<{
      unreadCount: number;
      pendingApprovalsCount: number | null;
      items: Array<{ id: string; type: string; message: string; relatedApprovalId: string | null; readAt: string | null }>;
    }>();
    expect(notifAJson.unreadCount).toBe(1);
    expect(notifAJson.pendingApprovalsCount).toBeNull();
    const rejNotif = notifAJson.items.find((n) => n.relatedApprovalId === approvalId);
    expect(rejNotif?.type).toBe("REQUEST_REJECTED");
    expect(rejNotif?.message).toContain("Needs contract verification");

    // ADMIN A sees Rejected status + exact reason on /admin/my-requests
    const reqA = await app.inject({
      method: "GET",
      url: "/api/v1/admin/my-requests",
      headers: { authorization: `Bearer ${adminAToken}` },
    });
    expect(reqA.statusCode).toBe(200);
    const myItem = reqA
      .json<{ items: Array<{ id: string; status: string; rejectionReason: string | null }> }>()
      .items.find((r) => r.id === approvalId);
    expect(myItem?.status).toBe("REJECTED");
    expect(myItem?.rejectionReason).toBe("Needs contract verification");
  });

  it("3. Enforces strict isolation: ADMIN B cannot see ADMIN A's requests/notifications or call /super-admin/approvals", async () => {
    const reqB = await app.inject({
      method: "GET",
      url: "/api/v1/admin/my-requests",
      headers: { authorization: `Bearer ${adminBToken}` },
    });
    expect(reqB.statusCode).toBe(200);
    expect(reqB.json<{ items: Array<{ id: string }> }>().items.map((i) => i.id)).not.toContain(approvalId);

    const notifB = await app.inject({
      method: "GET",
      url: "/api/v1/admin/notifications",
      headers: { authorization: `Bearer ${adminBToken}` },
    });
    expect(notifB.statusCode).toBe(200);
    expect(notifB.json<{ unreadCount: number; items: unknown[] }>().unreadCount).toBe(0);
    expect(notifB.json<{ items: unknown[] }>().items.length).toBe(0);

    const superApprovalsB = await app.inject({
      method: "GET",
      url: "/api/v1/super-admin/approvals",
      headers: { authorization: `Bearer ${adminBToken}` },
    });
    expect(superApprovalsB.statusCode).toBe(403);
  });

  it("4. Notifications persist across reloads and mark-read works cleanly for recipient only", async () => {
    // Reload check before mark-read: still unread = 1
    const before = await app.inject({
      method: "GET",
      url: "/api/v1/admin/notifications",
      headers: { authorization: `Bearer ${adminAToken}` },
    });
    const beforeJson = before.json<{
      unreadCount: number;
      items: Array<{ id: string; readAt: string | null }>;
    }>();
    expect(beforeJson.unreadCount).toBe(1);
    const notifId = beforeJson.items[0]!.id;

    // ADMIN B trying to mark ADMIN A's notification read has zero effect
    await app.inject({
      method: "POST",
      url: `/api/v1/admin/notifications/${notifId}/read`,
      headers: { authorization: `Bearer ${adminBToken}`, origin },
    });
    const stillUnread = await app.inject({
      method: "GET",
      url: "/api/v1/admin/notifications",
      headers: { authorization: `Bearer ${adminAToken}` },
    });
    expect(stillUnread.json<{ unreadCount: number }>().unreadCount).toBe(1);

    // ADMIN A marks read -> unreadCount becomes 0, item persists with readAt set
    const markRes = await app.inject({
      method: "POST",
      url: `/api/v1/admin/notifications/${notifId}/read`,
      headers: { authorization: `Bearer ${adminAToken}`, origin },
    });
    expect(markRes.statusCode).toBe(200);

    const after = await app.inject({
      method: "GET",
      url: "/api/v1/admin/notifications",
      headers: { authorization: `Bearer ${adminAToken}` },
    });
    const afterJson = after.json<{
      unreadCount: number;
      items: Array<{ id: string; readAt: string | null }>;
    }>();
    expect(afterJson.unreadCount).toBe(0);
    expect(afterJson.items.find((i) => i.id === notifId)?.readAt).not.toBeNull();
  });
});
