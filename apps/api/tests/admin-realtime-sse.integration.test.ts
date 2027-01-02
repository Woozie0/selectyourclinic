import { generateKeyPairSync, randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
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

interface ParsedSseEvent {
  event: string;
  data: Record<string, unknown>;
}

async function openSseClient(baseUrl: string, token: string) {
  const controller = new AbortController();
  const res = await fetch(`${baseUrl}/api/v1/admin/events`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "text/event-stream",
    },
    signal: controller.signal,
  });

  const events: ParsedSseEvent[] = [];
  const waiters: Array<() => void> = [];

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const pump = (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buffer.indexOf("\n\n")) !== -1) {
          const chunk = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          if (!chunk.trim() || chunk.startsWith(":")) continue;

          let eventName = "message";
          let dataLine = "";
          for (const line of chunk.split("\n")) {
            if (line.startsWith("event:")) {
              eventName = line.slice("event:".length).trim();
            } else if (line.startsWith("data:")) {
              dataLine += line.slice("data:".length).trim();
            }
          }
          if (dataLine) {
            try {
              events.push({ event: eventName, data: JSON.parse(dataLine) });
              for (const w of waiters.splice(0)) w();
            } catch {
              // ignore
            }
          }
        }
      }
    } catch {
      // Aborted on close
    }
  })();

  async function waitForEvent(
    predicate: (e: ParsedSseEvent) => boolean,
    timeoutMs = 2000,
  ): Promise<ParsedSseEvent> {
    const existing = events.find(predicate);
    if (existing) return existing;

    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timed out waiting for SSE event (${timeoutMs}ms)`)),
        timeoutMs,
      );
      const check = () => {
        const found = events.find(predicate);
        if (found) {
          clearTimeout(timer);
          resolvePromise(found);
        } else {
          waiters.push(check);
        }
      };
      waiters.push(check);
    });
  }

  async function close() {
    controller.abort();
    await reader.cancel().catch(() => undefined);
    await pump.catch(() => undefined);
  }

  return { res, events, waitForEvent, close };
}

describe("Admin Real-Time SSE Stream (/api/v1/admin/events) & Audio Asset", () => {
  let app: FastifyInstance;
  let baseUrl: string;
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

  beforeAll(async () => {
    const keys = generateTestEd25519Keys();
    const testEnv = {
      ...baseEnv,
      SUPER_ADMIN_EMAIL: "",
      JWT_KID: "syc-sse-test-kid",
      JWT_ED25519_PRIVATE_KEY_B64: keys.privateKeyB64,
      JWT_ED25519_PUBLIC_KEY_B64: keys.publicKeyB64,
    };

    app = await buildApp({ env: testEnv });
    baseUrl = await app.listen({ port: 0, host: "127.0.0.1" });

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

    const emailA = `sse-admin-a-${randomUUID()}@selectyourclinic.local`;
    const emailB = `sse-admin-b-${randomUUID()}@selectyourclinic.local`;
    const passHash = await hashPassword("SseAdminPass!2026");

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
            slug: `sse-test-clinic-${randomUUID().slice(0, 8)}`,
            name: "SSE Test Clinic",
            legalName: "SSE Test Clinic Ltd.",
            countryCode: "TR",
            city: "Istanbul",
            district: "Kadikoy",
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

  it("1. Rejects unauthenticated callers with 403 and verifies custom audio asset exists", async () => {
    const res = await fetch(`${baseUrl}/api/v1/admin/events`);
    expect(res.status).toBe(403);

    const soundPath = resolve(process.cwd(), "../web/public/sounds/notif-syc.mp3");
    expect(existsSync(soundPath)).toBe(true);
    expect(statSync(soundPath).size).toBeGreaterThan(1000);
  });

  it("2. Delivers live SSE events in <1s with strict role & user isolation across SUPER_ADMIN, ADMIN A, and ADMIN B", async () => {
    const superStream = await openSseClient(baseUrl, superAdminToken);
    const adminAStream = await openSseClient(baseUrl, adminAToken);
    const adminBStream = await openSseClient(baseUrl, adminBToken);

    try {
      expect(superStream.res.status).toBe(200);
      expect(superStream.res.headers.get("content-type")).toContain("text/event-stream");
      expect(superStream.res.headers.get("x-accel-buffering")).toBe("no");

      await Promise.all([
        superStream.waitForEvent((e) => e.event === "ready"),
        adminAStream.waitForEvent((e) => e.event === "ready"),
        adminBStream.waitForEvent((e) => e.event === "ready"),
      ]);

      // A. ADMIN A submits a clinic verification change -> SUPER_ADMIN gets notification_created + approvals_updated
      const queueRes = await fetch(
        `${baseUrl}/api/v1/admin/clinics/${createdClinicId}/verification`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${adminAToken}`,
            Origin: origin,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ verificationStatus: "VERIFIED" }),
        },
      );
      expect(queueRes.status).toBe(202);
      const { approvalId } = (await queueRes.json()) as { approvalId: string };
      createdApprovalIds.push(approvalId);

      const superNotif = await superStream.waitForEvent(
        (e) => e.event === "notification_created",
        1500,
      );
      expect(superNotif.data.notification).toBeTruthy();
      await superStream.waitForEvent((e) => e.event === "approvals_updated", 1500);
      await adminAStream.waitForEvent((e) => e.event === "my_requests_updated", 1500);

      // ADMIN B must NOT have received SUPER_ADMIN's notification or ADMIN A's private request event
      expect(
        adminBStream.events.some(
          (e) =>
            e.event === "notification_created" ||
            e.event === "approvals_updated" ||
            e.event === "my_requests_updated",
        ),
      ).toBe(false);

      // B. SUPER_ADMIN rejects with reason -> ADMIN A gets live notification_created with exact reason
      const rejectRes = await fetch(
        `${baseUrl}/api/v1/super-admin/approvals/${approvalId}/reject`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${superAdminToken}`,
            Origin: origin,
            "X-SYC-CSRF": "1",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ reason: "Needs contract verification" }),
        },
      );
      expect(rejectRes.status).toBe(200);

      const adminANotif = await adminAStream.waitForEvent(
        (e) => e.event === "notification_created",
        1500,
      );
      const notifObj = adminANotif.data.notification as { message: string; type: string };
      expect(notifObj.type).toBe("REQUEST_REJECTED");
      expect(notifObj.message).toContain("Needs contract verification");

      // ADMIN B STILL receives ZERO private notifications
      expect(
        adminBStream.events.some((e) => e.event === "notification_created"),
      ).toBe(false);

      // C. Direct SUPER_ADMIN clinic update -> ALL_ADMINS (both A & B) receive clinics_updated
      const directRes = await fetch(
        `${baseUrl}/api/v1/admin/clinics/${createdClinicId}/verification`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${superAdminToken}`,
            Origin: origin,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ verificationStatus: "VERIFIED" }),
        },
      );
      expect(directRes.status).toBe(200);

      await Promise.all([
        adminAStream.waitForEvent((e) => e.event === "clinics_updated", 1500),
        adminBStream.waitForEvent((e) => e.event === "clinics_updated", 1500),
      ]);
    } finally {
      await Promise.all([
        superStream.close(),
        adminAStream.close(),
        adminBStream.close(),
      ]);
    }
  });
});
