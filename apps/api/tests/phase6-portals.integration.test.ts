import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray, like } from "drizzle-orm";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { getEnv } from "../src/config/env.js";
import { closeAppPool, withDbContext } from "../src/db/client.js";
import {
  clinicKnowledgeEntries,
  clinics,
  userTotpSecrets,
} from "../src/db/schema.js";
import { runSeed } from "../src/db/seed.js";
import { SEED_IDS } from "../src/db/seed-clinics-catalog.js";
import { closeValkey, getValkey } from "../src/infra/valkey.js";
import { generateCurrentTotp } from "../src/security/auth/totp.js";
import { cleanupSyntheticTestFixtures } from "./helpers/test-cleanup.js";

const TEST_SEED_PASSWORD = "SeedDevPassword!2026";
const enrolledBackupCodes = new Map<string, string[]>();

async function loginAndVerifyMfa(
  app: FastifyInstance,
  email: string,
  ip: string,
): Promise<{ jwt: string }> {
  const loginRes = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    remoteAddress: ip,
    payload: { email, password: TEST_SEED_PASSWORD },
  });
  expect(loginRes.statusCode).toBe(200);
  const body = loginRes.json();
  const preJwt = body.accessToken as string;
  expect(body.user.mfaRequired).toBe(true);

  if (body.user.mfaEnrolled) {
    const backupCode = enrolledBackupCodes.get(email)?.pop();
    expect(backupCode).toBeTruthy();
    const challengeRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/mfa/challenge",
      remoteAddress: ip,
      headers: { authorization: `Bearer ${preJwt}` },
      payload: { code: backupCode },
    });
    expect(challengeRes.statusCode).toBe(200);
    return { jwt: challengeRes.json().accessToken as string };
  }

  const setupRes = await app.inject({
    method: "POST",
    url: "/api/v1/auth/mfa/setup",
    remoteAddress: ip,
    headers: { authorization: `Bearer ${preJwt}` },
  });
  expect(setupRes.statusCode).toBe(200);
  const secretBase32 = setupRes.json().secretBase32 as string;
  const backupCodes = setupRes.json().backupCodes as string[];
  expect(setupRes.json().otpauthUri).toContain("otpauth://totp/");
  expect(backupCodes).toHaveLength(8);
  enrolledBackupCodes.set(email, [...backupCodes]);

  const code = generateCurrentTotp(secretBase32);
  const verifyRes = await app.inject({
    method: "POST",
    url: "/api/v1/auth/mfa/verify",
    remoteAddress: ip,
    headers: { authorization: `Bearer ${preJwt}` },
    payload: { code },
  });
  expect(verifyRes.statusCode).toBe(200);
  return { jwt: verifyRes.json().accessToken as string };
}

describe("Phase 6 — Clinic B2B Portal, 2FA TOTP, Guide Console & Platform Admin Console", () => {
  const env = getEnv();
  let app: FastifyInstance;
  const createdKnowledgeIds: string[] = [];
  const createdMessageIds: string[] = [];

  beforeAll(async () => {
    await runSeed();
    await withDbContext(
      { userId: SEED_IDS.adminUser, role: "PLATFORM_ADMIN" },
      async (tx) => {
        await tx
          .delete(userTotpSecrets)
          .where(
            inArray(userTotpSecrets.userId, [
              SEED_IDS.adminUser,
              SEED_IDS.guideUser,
              SEED_IDS.alderAdminUser,
              SEED_IDS.hospitadentAdminUser,
              SEED_IDS.hospitadentStaffUser,
            ]),
          );
      },
    );
    await getValkey().flushdb();
    app = await buildApp({ env });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();

    // Restore clean seeded baseline (remove phase6 test webhook grants/knowledge/messages)
    const pool = new pg.Pool({ connectionString: env.DATABASE_MIGRATOR_URL });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)",
      );
      await client.query(
        "ALTER TABLE credit_ledger DISABLE ROW LEVEL SECURITY",
      );
      await client.query(
        "ALTER TABLE credit_ledger DISABLE TRIGGER trg_credit_ledger_immutable",
      );
      try {
        await client.query(
          "DELETE FROM credit_ledger WHERE idempotency_key LIKE 'stripe:evt_mock_%'",
        );
      } finally {
        await client.query(
          "ALTER TABLE credit_ledger ENABLE TRIGGER trg_credit_ledger_immutable",
        );
        await client.query(
          "ALTER TABLE credit_ledger ENABLE ROW LEVEL SECURITY",
        );
      }
      await client.query(
        "DELETE FROM stripe_webhook_events WHERE stripe_event_id LIKE 'evt_mock_%'",
      );
      if (createdMessageIds.length > 0) {
        await client.query(
          "DELETE FROM messages WHERE id = ANY($1::uuid[])",
          [createdMessageIds],
        );
      }
      if (createdKnowledgeIds.length > 0) {
        await client.query(
          "DELETE FROM clinic_knowledge_entries WHERE id = ANY($1::uuid[])",
          [createdKnowledgeIds],
        );
      }
      await client.query(
        "UPDATE guide_assignments SET status = 'ACTIVE' WHERE guide_id = $1",
        [SEED_IDS.guideProfile],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
      await pool.end();
    }

    await cleanupSyntheticTestFixtures({ resetTotpForSeededUsers: true });
    await runSeed();
    await closeValkey();
    await closeAppPool();
  });

  it("1. Clinic A (Hospitadent) MFA + match detail respects consent boundaries & blocks Clinic B (Dentakay) tenant isolation", async () => {
    const clinicA = await loginAndVerifyMfa(
      app,
      "admin@hospitadent.local",
      "10.60.1.1",
    );
    const clinicB = await loginAndVerifyMfa(
      app,
      "admin@clinic-alder.local",
      "10.60.1.2",
    );

    // Clinic A profile shows real logo
    const profileA = await app.inject({
      method: "GET",
      url: "/api/v1/clinic-portal/profile",
      headers: { authorization: `Bearer ${clinicA.jwt}` },
    });
    expect(profileA.statusCode).toBe(200);
    expect(profileA.json().name).toBe("Hospitadent Dental Group");
    expect(profileA.json().logoUrl).toBe(
      "/public-media/clinics/logos/hospitadent.webp",
    );

    // Clinic A match with Claire Moreau has NO file consent yet -> zero PHI, zero files listed
    const detailClaire = await app.inject({
      method: "GET",
      url: `/api/v1/clinic-portal/matches/${SEED_IDS.matchHospitadentClaire}`,
      headers: { authorization: `Bearer ${clinicA.jwt}` },
    });
    expect(detailClaire.statusCode).toBe(200);
    expect(detailClaire.json().criteria.treatmentIntent).toBe("NOT_SURE_YET");
    expect(detailClaire.json().consents.medicalFileAccess).toBe(false);
    expect(detailClaire.json().patientSummary).toBeNull();
    expect(detailClaire.json().medicalFiles).toHaveLength(0);
    expect(detailClaire.json().medicalAccessBlockedReason).toBe(
      "CONSENT_REQUIRED",
    );

    // Clinic B match with Lukas Weber DOES have active file + KVKK consent
    const detailLukas = await app.inject({
      method: "GET",
      url: `/api/v1/clinic-portal/matches/${SEED_IDS.matchAlder}`,
      headers: { authorization: `Bearer ${clinicB.jwt}` },
    });
    expect(detailLukas.statusCode).toBe(200);
    expect(detailLukas.json().consents.medicalFileAccess).toBe(true);
    expect(detailLukas.json().consents.crossBorderTransferKvkk).toBe(true);
    expect(detailLukas.json().patientSummary.firstName).toBe("Lukas");
    expect(detailLukas.json().medicalFiles.length).toBeGreaterThanOrEqual(1);

    // Multi-tenant isolation: Clinic B cannot access Clinic A's match
    const crossTenant = await app.inject({
      method: "GET",
      url: `/api/v1/clinic-portal/matches/${SEED_IDS.matchHospitadentClaire}`,
      headers: { authorization: `Bearer ${clinicB.jwt}` },
    });
    expect(crossTenant.statusCode).toBe(404);

    // Clinic A team only returns Hospitadent members (2: admin + staff)
    const teamA = await app.inject({
      method: "GET",
      url: "/api/v1/clinic-portal/team",
      headers: { authorization: `Bearer ${clinicA.jwt}` },
    });
    expect(teamA.statusCode).toBe(200);
    const teamEmails = (teamA.json().items as Array<{ email: string }>).map(
      (m) => m.email,
    );
    expect(teamEmails).toContain("admin@hospitadent.local");
    expect(teamEmails).toContain("staff@hospitadent.local");
    expect(teamEmails).not.toContain("admin@clinic-alder.local");
  });

  it("2. CLINIC_STAFF RBAC blocks billing, team, profile & knowledge mutations while permitting read & concierge search reflects new knowledge", async () => {
    const clinicA = await loginAndVerifyMfa(
      app,
      "admin@hospitadent.local",
      "10.60.2.1",
    );
    const staffA = await loginAndVerifyMfa(
      app,
      "staff@hospitadent.local",
      "10.60.2.2",
    );

    // Staff allowed on profile & match detail
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/clinic-portal/profile",
          headers: { authorization: `Bearer ${staffA.jwt}` },
        })
      ).statusCode,
    ).toBe(200);

    // Staff blocked (403) on billing, team, knowledge write, profile patch
    for (const check of [
      { method: "GET" as const, url: "/api/v1/clinic-portal/billing/summary" },
      { method: "GET" as const, url: "/api/v1/clinic-portal/team" },
      {
        method: "POST" as const,
        url: "/api/v1/clinic-portal/knowledge",
        payload: {
          entryType: "FAQ",
          title: "Staff attempt",
          body: "Should be blocked for staff role",
        },
      },
      {
        method: "PATCH" as const,
        url: "/api/v1/clinic-portal/profile",
        payload: { district: "Test" },
      },
    ]) {
      const res = await app.inject({
        method: check.method,
        url: check.url,
        headers: { authorization: `Bearer ${staffA.jwt}` },
        ...(check.payload ? { payload: check.payload } : {}),
      });
      expect(res.statusCode).toBe(403);
    }

    // CLINIC_ADMIN adds knowledge entry -> tsvector auto-updated -> Concierge discovers Hospitadent via unique token
    const uniqueToken = "zirconiasleepprotocol99";
    const addK = await app.inject({
      method: "POST",
      url: "/api/v1/clinic-portal/knowledge",
      headers: { authorization: `Bearer ${clinicA.jwt}` },
      payload: {
        entryType: "HIGHLIGHT",
        title: `Unique ${uniqueToken} suite`,
        body: `Full painless ${uniqueToken} care with dedicated French support.`,
        tags: [uniqueToken, "gentle"],
        anxietyFriendly: true,
        sedationAvailable: true,
      },
    });
    expect(addK.statusCode).toBe(201);
    const kId = addK.json().id as string;
    createdKnowledgeIds.push(kId);

    const conciergeHit = await app.inject({
      method: "POST",
      url: "/api/v1/concierge/message",
      remoteAddress: "10.60.2.3",
      payload: {
        message: `Interested in ${uniqueToken}`,
        locale: "en",
      },
    });
    expect(conciergeHit.statusCode).toBe(200);
    expect(
      (
        conciergeHit.json().recommendedClinics as Array<{
          clinicSlug: string;
        }>
      ).some((c) => c.clinicSlug === "hospitadent-bakirkoy"),
    ).toBe(true);

    // Delete knowledge entry cleanly
    const delK = await app.inject({
      method: "DELETE",
      url: `/api/v1/clinic-portal/knowledge/${kId}`,
      headers: { authorization: `Bearer ${clinicA.jwt}` },
    });
    expect(delK.statusCode).toBe(200);
  });

  it("3. Local 0 EUR Stripe checkout simulator signs real HMAC Stripe-Signature webhook idempotently", async () => {
    const clinicA = await loginAndVerifyMfa(
      app,
      "admin@hospitadent.local",
      "10.60.3.1",
    );

    const beforeRes = await app.inject({
      method: "GET",
      url: "/api/v1/clinic-portal/billing/summary",
      headers: { authorization: `Bearer ${clinicA.jwt}` },
    });
    const balanceBefore = beforeRes.json().creditBalance as number;

    const checkoutRes = await app.inject({
      method: "POST",
      url: "/api/v1/clinic-portal/billing/checkout",
      headers: { authorization: `Bearer ${clinicA.jwt}` },
      payload: {
        kind: "CREDIT_PACK",
        creditsAmount: 15,
        successUrl: "http://localhost:3000/clinic-portal/billing",
        cancelUrl: "http://localhost:3000/clinic-portal/billing",
      },
    });
    expect(checkoutRes.statusCode).toBe(201);
    const sessionId = checkoutRes.json().checkoutSessionId as string;

    const sim1 = await app.inject({
      method: "POST",
      url: "/api/v1/clinic-portal/billing/simulate-checkout",
      headers: { authorization: `Bearer ${clinicA.jwt}` },
      payload: { checkoutSessionId: sessionId },
    });
    expect(sim1.statusCode).toBe(200);
    expect(sim1.json().received).toBe(true);
    expect(sim1.json().deduplicated).toBe(false);
    expect(sim1.json().balanceAfter).toBe(balanceBefore + 15);

    // Replay same simulated session -> idempotent deduplicated=true, no double grant
    const sim2 = await app.inject({
      method: "POST",
      url: "/api/v1/clinic-portal/billing/simulate-checkout",
      headers: { authorization: `Bearer ${clinicA.jwt}` },
      payload: { checkoutSessionId: sessionId },
    });
    expect(sim2.statusCode).toBe(200);
    expect(sim2.json().deduplicated).toBe(true);

    // Clinic B cannot simulate Clinic A's checkout session
    const clinicB = await loginAndVerifyMfa(
      app,
      "admin@clinic-alder.local",
      "10.60.3.2",
    );
    const crossSim = await app.inject({
      method: "POST",
      url: "/api/v1/clinic-portal/billing/simulate-checkout",
      headers: { authorization: `Bearer ${clinicB.jwt}` },
      payload: { checkoutSessionId: sessionId },
    });
    expect(crossSim.statusCode).toBe(403);
  });

  it("4. Patient Guide console exposes assigned dossiers, encrypted chat & status toggle while blocking non-guide endpoints", async () => {
    const guide = await loginAndVerifyMfa(
      app,
      "elif@selectyourclinic.local",
      "10.60.4.1",
    );

    const listRes = await app.inject({
      method: "GET",
      url: "/api/v1/guide/assignments",
      headers: { authorization: `Bearer ${guide.jwt}` },
    });
    expect(listRes.statusCode).toBe(200);
    const items = listRes.json().items as Array<{
      assignmentId: string;
      patientId: string;
      isUnsure: boolean;
    }>;
    expect(items.some((i) => i.patientId === SEED_IDS.patient3Profile && i.isUnsure)).toBe(
      true,
    );

    const lukasAssignment = items.find(
      (i) => i.patientId === SEED_IDS.patient1Profile,
    )!;
    const detailRes = await app.inject({
      method: "GET",
      url: `/api/v1/guide/assignments/${lukasAssignment.assignmentId}`,
      headers: { authorization: `Bearer ${guide.jwt}` },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().patientFirstName).toBe("Lukas");
    expect(detailRes.json().matches.length).toBeGreaterThanOrEqual(1);

    // Guide sends encrypted support message on Lukas's active match
    const msgRes = await app.inject({
      method: "POST",
      url: `/api/v1/matches/${SEED_IDS.matchAlder}/messages`,
      headers: { authorization: `Bearer ${guide.jwt}` },
      payload: { body: "Hello Lukas, I am Elif your guide and ready to help." },
    });
    expect(msgRes.statusCode).toBe(201);
    createdMessageIds.push(msgRes.json().id as string);

    // Status update + restore
    const closeRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/guide/assignments/${lukasAssignment.assignmentId}/status`,
      headers: { authorization: `Bearer ${guide.jwt}` },
      payload: { status: "CLOSED" },
    });
    expect(closeRes.statusCode).toBe(200);
    expect(closeRes.json().status).toBe("CLOSED");

    // Blocked on Admin & Clinic Portal
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/admin/clinics",
          headers: { authorization: `Bearer ${guide.jwt}` },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/clinic-portal/profile",
          headers: { authorization: `Bearer ${guide.jwt}` },
        })
      ).statusCode,
    ).toBe(403);
  });

  it("5. Platform Admin console lists all 12 clinics, filters audit logs without PHI & moderates verification", async () => {
    const admin = await loginAndVerifyMfa(
      app,
      "admin@selectyourclinic.local",
      "10.60.5.1",
    );

    const clinicsRes = await app.inject({
      method: "GET",
      url: "/api/v1/admin/clinics",
      headers: { authorization: `Bearer ${admin.jwt}` },
    });
    expect(clinicsRes.statusCode).toBe(200);
    expect(clinicsRes.json().items).toHaveLength(12);
    expect(clinicsRes.json().items[0]).not.toHaveProperty("patientSummary");

    // Suspend then re-verify one clinic
    const suspendRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/admin/clinics/${SEED_IDS.clinicCedar}/verification`,
      headers: { authorization: `Bearer ${admin.jwt}` },
      payload: { verificationStatus: "SUSPENDED", reason: "Routine check" },
    });
    expect(suspendRes.statusCode).toBe(200);
    expect(suspendRes.json().verificationStatus).toBe("SUSPENDED");

    const restoreRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/admin/clinics/${SEED_IDS.clinicCedar}/verification`,
      headers: { authorization: `Bearer ${admin.jwt}` },
      payload: { verificationStatus: "VERIFIED", reason: "Check passed" },
    });
    expect(restoreRes.statusCode).toBe(200);

    // Filter audit logs for AUTH_MFA_ENABLED and ensure zero PHI leakage
    const auditRes = await app.inject({
      method: "GET",
      url: "/api/v1/admin/audit-logs?action=AUTH_MFA_ENABLED&limit=10",
      headers: { authorization: `Bearer ${admin.jwt}` },
    });
    expect(auditRes.statusCode).toBe(200);
    expect(auditRes.json().items.length).toBeGreaterThan(0);
    const rawAuditStr = JSON.stringify(auditRes.json().items);
    expect(rawAuditStr).not.toContain("SeedDevPassword");
    expect(rawAuditStr).not.toContain("Missing upper left molar");
  });
});
