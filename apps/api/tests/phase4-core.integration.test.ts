import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { getEnv } from "../src/config/env.js";
import { closeAppPool, withDbContext } from "../src/db/client.js";
import {
  auditLogs,
  b2bPlans,
  clinicMembers,
  clinics,
  clinicSubscriptions,
  clinicTreatments,
  creditLedger,
  messages,
  patientDataKeys,
  treatments,
  userTotpSecrets,
  users,
  visibilityBoosts,
} from "../src/db/schema.js";
import { runSeed } from "../src/db/seed.js";
import { closeValkey, getValkey } from "../src/infra/valkey.js";
import { signTestStripeWebhookPayload } from "../src/modules/billing/billing-provider.js";
import { hashPassword } from "../src/security/auth/password.js";
import { generateCurrentTotp } from "../src/security/auth/totp.js";
import {
  computeBlindIndex,
  LocalMasterKeyProvider,
  PatientDataShreddedError,
  PatientEnvelopeCrypto,
} from "../src/security/crypto/index.js";
import { cleanupSyntheticTestFixtures } from "./helpers/test-cleanup.js";

const SEED_IDS = {
  adminUser: "10000000-0000-4000-8000-000000000001",
  alderAdminUser: "10000000-0000-4000-8000-000000000011",
  birchAdminUser: "10000000-0000-4000-8000-000000000012",
  clinicAlder: "40000000-0000-4000-8000-000000000001",
  clinicBirch: "40000000-0000-4000-8000-000000000002",
  clinicCedar: "40000000-0000-4000-8000-000000000003",
  txImplants: "50000000-0000-4000-8000-000000000001",
  txVeneers: "50000000-0000-4000-8000-000000000002",
  planVerified: "60000000-0000-4000-8000-000000000001",
};

function buildMultipartBody(
  fieldName: string,
  filename: string,
  contentType: string,
  fileBuffer: Buffer,
) {
  const boundary = `----SYCBoundary${randomUUID().replace(/-/g, "")}`;
  const header = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    "utf8",
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    payload: Buffer.concat([header, fileBuffer, footer]),
  };
}

async function loginAndEnrollMfa(
  app: FastifyInstance,
  email: string,
  password: string,
  ip: string,
): Promise<string> {
  const loginRes = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    remoteAddress: ip,
    payload: { email, password },
  });
  if (loginRes.statusCode !== 200) {
    throw new Error(`Login failed for ${email}: ${loginRes.body}`);
  }
  const preJwt = loginRes.json().accessToken as string;
  const setupRes = await app.inject({
    method: "POST",
    url: "/api/v1/auth/mfa/setup",
    headers: { authorization: `Bearer ${preJwt}` },
  });
  const code = generateCurrentTotp(setupRes.json().secretBase32);
  const verifyRes = await app.inject({
    method: "POST",
    url: "/api/v1/auth/mfa/verify",
    headers: { authorization: `Bearer ${preJwt}` },
    payload: { code },
  });
  return verifyRes.json().accessToken as string;
}

describe("Phase 4 — Matching Engine, B2B Billing/Stripe, Medical Vault, Encrypted Messaging, SSE & Media", () => {
  const env = getEnv();
  let app: FastifyInstance;
  let baseUrl: string;

  beforeAll(async () => {
    await runSeed();
    await withDbContext(
      { userId: SEED_IDS.adminUser, role: "PLATFORM_ADMIN" },
      async (tx) => {
        await tx
          .delete(userTotpSecrets)
          .where(
            inArray(userTotpSecrets.userId, [
              SEED_IDS.alderAdminUser,
              SEED_IDS.birchAdminUser,
            ]),
          );
      },
    );
    await getValkey().flushdb();
    app = await buildApp({ env });
    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    baseUrl = address;
  });

  afterAll(async () => {
    await app.close();
    await withDbContext(
      { userId: SEED_IDS.adminUser, role: "PLATFORM_ADMIN" },
      async (tx) => {
        await tx
          .delete(visibilityBoosts)
          .where(
            inArray(visibilityBoosts.clinicId, [
              SEED_IDS.clinicBirch,
              SEED_IDS.clinicCedar,
            ]),
          );
      },
    );
    await cleanupSyntheticTestFixtures({ resetTotpForSeededUsers: true });
    await runSeed();
    await closeValkey();
    await closeAppPool();
  });

  it("1. Explainable Matching, NOT_SURE_YET Guide Flag, Side-by-Side Compare & Anti Pay-to-Win Boost Guard", async () => {
    const email = `match.${randomUUID().slice(0, 8)}@patient-test.local`;
    const regRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      remoteAddress: "10.20.1.1",
      payload: {
        email,
        password: "MatchingPatientPass!2026",
        firstName: "Jonas",
        lastName: "Keller",
        phone: `+4915${String(Math.floor(10000000 + Math.random() * 89999999))}`,
        preferredLocale: "de",
        countryCode: "DE",
      },
    });
    const patJwt = regRes.json().accessToken as string;

    // Activate a boost on Clinic Cedar (which ONLY offers veneers-crowns, NOT dental-implants)
    // and also on Clinic Birch (which DOES offer dental-implants -> suitabilityScore >= 60)
    const now = new Date();
    const tomorrow = new Date(now.getTime() + 24 * 3600 * 1000);
    await withDbContext(
      { userId: SEED_IDS.adminUser, role: "PLATFORM_ADMIN" },
      async (tx) => {
        await tx.insert(visibilityBoosts).values([
          {
            clinicId: SEED_IDS.clinicCedar,
            targetTreatmentId: null,
            startsAt: new Date(now.getTime() - 60000),
            endsAt: tomorrow,
            budgetCapEurCents: 10000,
            isActive: true,
          },
          {
            clinicId: SEED_IDS.clinicBirch,
            targetTreatmentId: SEED_IDS.txImplants,
            startsAt: new Date(now.getTime() - 60000),
            endsAt: tomorrow,
            budgetCapEurCents: 10000,
            isActive: true,
          },
        ]);
      },
    );

    // 1a. Patient requests IMPLANTS
    const qualRes = await app.inject({
      method: "POST",
      url: "/api/v1/patients/me/qualifications",
      headers: { authorization: `Bearer ${patJwt}` },
      payload: {
        step1TreatmentIntent: "IMPLANTS",
        step2Priorities: ["REMOTE_AFTERCARE"],
        step3BudgetEurMax: 6500,
        step3PreferredTimeline: "WITHIN_3_MONTHS",
      },
    });
    expect(qualRes.statusCode).toBe(201);

    const discRes = await app.inject({
      method: "POST",
      url: "/api/v1/matches/discover",
      headers: { authorization: `Bearer ${patJwt}` },
      payload: {},
    });
    expect(discRes.statusCode).toBe(200);
    const discBody = discRes.json() as {
      guideRecommended: boolean;
      items: Array<{
        id: string;
        clinicId: string;
        clinicName: string;
        suitabilityScore: number;
        visibilityBoostApplied: boolean;
        isFeaturedPartner: boolean;
        fitReasons: Array<{ code: string; label: string }>;
      }>;
    };
    expect(discBody.guideRecommended).toBe(false);

    const cedar = discBody.items.find(
      (i) => i.clinicId === SEED_IDS.clinicCedar,
    )!;
    const alder = discBody.items.find(
      (i) => i.clinicId === SEED_IDS.clinicAlder,
    )!;
    const birch = discBody.items.find(
      (i) => i.clinicId === SEED_IDS.clinicBirch,
    )!;

    // Anti Pay-to-Win: unsuitable Clinic Cedar (<60) CANNOT receive boost even though boost exists
    expect(cedar.suitabilityScore).toBeLessThan(60);
    expect(cedar.visibilityBoostApplied).toBe(false);
    expect(cedar.isFeaturedPartner).toBe(false);

    // Suitable clinics score >= 60 and have transparent fitReasons
    expect(alder.suitabilityScore).toBeGreaterThanOrEqual(60);
    expect(alder.fitReasons.length).toBeGreaterThan(0);
    expect(birch.suitabilityScore).toBeGreaterThanOrEqual(60);
    expect(birch.visibilityBoostApplied).toBe(true);
    expect(birch.isFeaturedPartner).toBe(true);

    // Cedar ranks strictly below suitable clinics
    const cedarRankIdx = discBody.items.findIndex(
      (i) => i.clinicId === SEED_IDS.clinicCedar,
    );
    const alderRankIdx = discBody.items.findIndex(
      (i) => i.clinicId === SEED_IDS.clinicAlder,
    );
    expect(cedarRankIdx).toBeGreaterThan(alderRankIdx);

    // Compare endpoint (side-by-side)
    const compareRes = await app.inject({
      method: "GET",
      url: `/api/v1/matches/compare?ids=${alder.id},${birch.id}`,
      headers: { authorization: `Bearer ${patJwt}` },
    });
    expect(compareRes.statusCode).toBe(200);
    expect(compareRes.json().items).toHaveLength(2);

    // 1b. NOT_SURE_YET mode activates guideRecommended: true
    await app.inject({
      method: "POST",
      url: "/api/v1/patients/me/qualifications",
      headers: { authorization: `Bearer ${patJwt}` },
      payload: {
        step1TreatmentIntent: "NOT_SURE_YET",
        step2Priorities: ["GUIDANCE"],
        step3BudgetEurMax: 5000,
        step3PreferredTimeline: "EXPLORING",
      },
    });
    const unsureDisc = await app.inject({
      method: "POST",
      url: "/api/v1/matches/discover",
      headers: { authorization: `Bearer ${patJwt}` },
      payload: {},
    });
    expect(unsureDisc.statusCode).toBe(200);
    expect(unsureDisc.json().guideRecommended).toBe(true);
  });

  it("2. Asymmetric B2B Billing, 402 Insufficient Credits, Offer Debit & Idempotent Stripe HMAC Webhook", async () => {
    // Create an isolated clinic with 1 credit (VERIFIED offer requires 2 credits -> triggers 402)
    const isoClinicId = randomUUID();
    const isoAdminId = randomUUID();
    const isoAdminEmail = `b2b.${randomUUID().slice(0, 8)}@clinic.local`;
    const passHash = await hashPassword("ClinicB2BPass!2026");

    await withDbContext(
      { userId: SEED_IDS.adminUser, role: "PLATFORM_ADMIN" },
      async (tx) => {
        await tx.insert(users).values({
          id: isoAdminId,
          role: "CLINIC_ADMIN",
          emailNormalized: isoAdminEmail,
          emailBlindIdx: computeBlindIndex(
            isoAdminEmail,
            env.SYC_BLIND_INDEX_PEPPER_HEX,
          ),
          passwordHash: passHash,
        });
        await tx.insert(clinics).values({
          id: isoClinicId,
          slug: `b2b-test-${isoClinicId.slice(0, 8)}`,
          name: "Clinic B2B Test",
          legalName: "B2B Test A.Ş.",
          countryCode: "TR",
          city: "Istanbul",
          district: "Nişantaşı",
          verificationStatus: "VERIFIED",
          languagesSpoken: ["en"],
          aftercarePolicy: "Remote video follow-up",
        });
        await tx.insert(clinicMembers).values({
          clinicId: isoClinicId,
          userId: isoAdminId,
          memberRole: "CLINIC_ADMIN",
        });
        await tx.insert(clinicTreatments).values({
          clinicId: isoClinicId,
          treatmentId: SEED_IDS.txImplants,
          priceMinEur: 4500,
          priceMaxEur: 5500,
          stayDaysMin: 5,
          stayDaysMax: 6,
          visitsCount: 2,
          remoteAftercareIncluded: true,
        });
        const now = new Date();
        await tx.insert(clinicSubscriptions).values({
          clinicId: isoClinicId,
          planId: SEED_IDS.planVerified,
          stripeCustomerId: `cus_${isoClinicId.slice(0, 8)}`,
          status: "ACTIVE",
          currentPeriodStart: now,
          currentPeriodEnd: new Date(now.getTime() + 30 * 24 * 3600 * 1000),
        });
        await tx.insert(creditLedger).values({
          clinicId: isoClinicId,
          delta: 1,
          balanceAfter: 1,
          reason: "PACK_PURCHASE",
          idempotencyKey: `init:${isoClinicId}`,
        });
      },
    );

    // Register a patient and match with isoClinicId (100% free for patient)
    const patEmail = `b2bpat.${randomUUID().slice(0, 8)}@patient.local`;
    const patReg = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      remoteAddress: "10.20.2.1",
      payload: {
        email: patEmail,
        password: "PatientB2BPass!2026",
        firstName: "Emma",
        lastName: "Stone",
        phone: `+4477${String(Math.floor(10000000 + Math.random() * 89999999))}`,
        countryCode: "GB",
      },
    });
    const patJwt = patReg.json().accessToken as string;
    await app.inject({
      method: "POST",
      url: "/api/v1/patients/me/qualifications",
      headers: { authorization: `Bearer ${patJwt}` },
      payload: {
        step1TreatmentIntent: "IMPLANTS",
        step2Priorities: ["TRANSPARENT_PRICING"],
        step3BudgetEurMax: 6000,
        step3PreferredTimeline: "NEXT_MONTH",
      },
    });
    const disc = await app.inject({
      method: "POST",
      url: "/api/v1/matches/discover",
      headers: { authorization: `Bearer ${patJwt}` },
      payload: { limit: 20 },
    });
    const isoMatch = (
      disc.json().items as Array<{ id: string; clinicId: string }>
    ).find((m) => m.clinicId === isoClinicId)!;
    expect(isoMatch).toBeDefined();

    // Patient matches for free
    const matchAct = await app.inject({
      method: "POST",
      url: `/api/v1/matches/${isoMatch.id}/action`,
      headers: { authorization: `Bearer ${patJwt}` },
      payload: { action: "MATCHED" },
    });
    expect(matchAct.statusCode).toBe(200);
    expect(matchAct.json().state).toBe("MATCHED");

    // Clinic admin authenticates with MFA
    const clinicJwt = await loginAndEnrollMfa(
      app,
      isoAdminEmail,
      "ClinicB2BPass!2026",
      "10.20.2.2",
    );

    // Sending offer with only 1 credit (cost=2 for VERIFIED) fails with 402 Payment Required
    const failOffer = await app.inject({
      method: "POST",
      url: `/api/v1/clinic-portal/matches/${isoMatch.id}/offer`,
      headers: { authorization: `Bearer ${clinicJwt}` },
      payload: {
        confirmedPriceEur: 4800,
        stayDays: 5,
        visitsCount: 2,
        inclusions: ["Panoramic X-ray", "Hotel transfers"],
        aftercareProtocol: "Video check-up at 14 days",
        clinicMessage: "We confirmed €4,800 total.",
      },
    });
    expect(failOffer.statusCode).toBe(402);

    // Stripe webhook: invalid signature rejected (401)
    const webhookBody = JSON.stringify({
      id: `evt_test_${randomUUID()}`,
      type: "checkout.session.completed",
      data: {
        object: {
          clinicId: isoClinicId,
          creditsToGrant: 10,
        },
      },
    });

    const badSigRes = await app.inject({
      method: "POST",
      url: "/api/v1/webhooks/stripe",
      headers: {
        "content-type": "application/json",
        "stripe-signature": "t=1700000000,v1=deadbeef",
      },
      payload: webhookBody,
    });
    expect(badSigRes.statusCode).toBe(401);

    // Valid HMAC-SHA256 Stripe-Signature credits +10 (balance 1 -> 11)
    const validSig = signTestStripeWebhookPayload(
      webhookBody,
      env.STRIPE_WEBHOOK_SECRET,
    );
    const okHook1 = await app.inject({
      method: "POST",
      url: "/api/v1/webhooks/stripe",
      headers: {
        "content-type": "application/json",
        "stripe-signature": validSig,
      },
      payload: webhookBody,
    });
    expect(okHook1.statusCode).toBe(200);
    expect(okHook1.json().deduplicated).toBe(false);
    expect(okHook1.json().balanceAfter).toBe(11);

    // Replay SAME stripe_event_id -> deduplicated: true, balance untouched
    const okHook2 = await app.inject({
      method: "POST",
      url: "/api/v1/webhooks/stripe",
      headers: {
        "content-type": "application/json",
        "stripe-signature": validSig,
      },
      payload: webhookBody,
    });
    expect(okHook2.statusCode).toBe(200);
    expect(okHook2.json().deduplicated).toBe(true);

    // Now offer succeeds (11 - 2 = 9)
    const okOffer = await app.inject({
      method: "POST",
      url: `/api/v1/clinic-portal/matches/${isoMatch.id}/offer`,
      headers: { authorization: `Bearer ${clinicJwt}` },
      payload: {
        confirmedPriceEur: 4800,
        stayDays: 5,
        visitsCount: 2,
        inclusions: ["Panoramic X-ray", "Hotel transfers"],
        aftercareProtocol: "Video check-up at 14 days",
        clinicMessage: "We confirmed €4,800 total.",
      },
    });
    expect(okOffer.statusCode).toBe(201);
    expect(okOffer.json().balanceAfter).toBe(9);

    // Checkout & Boosts
    const checkoutRes = await app.inject({
      method: "POST",
      url: "/api/v1/clinic-portal/billing/checkout",
      headers: { authorization: `Bearer ${clinicJwt}` },
      payload: {
        kind: "CREDIT_PACK",
        creditsAmount: 10,
        successUrl: "http://localhost:3000/billing/success",
        cancelUrl: "http://localhost:3000/billing/cancel",
      },
    });
    expect(checkoutRes.statusCode).toBe(201);

    const boostRes = await app.inject({
      method: "POST",
      url: "/api/v1/clinic-portal/billing/boosts",
      headers: { authorization: `Bearer ${clinicJwt}` },
      payload: { durationDays: 7, budgetCapEurCents: 15000 },
    });
    expect(boostRes.statusCode).toBe(201);
    expect(boostRes.json().balanceAfter).toBe(4); // 9 - 5 = 4

    const summaryRes = await app.inject({
      method: "GET",
      url: "/api/v1/clinic-portal/billing/summary",
      headers: { authorization: `Bearer ${clinicJwt}` },
    });
    expect(summaryRes.statusCode).toBe(200);
    expect(summaryRes.json().creditBalance).toBe(4);
    expect(summaryRes.json().activeBoosts.length).toBeGreaterThanOrEqual(1);
  });

  it("3. Medical Vault: Sharp Pixel Re-Encode Strips EXIF/GPS, Rejects Fake/JS PDF, Consent-Gated 60s URLs & Audit Logs", async () => {
    const email = `vault.${randomUUID().slice(0, 8)}@patient-test.local`;
    const reg = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      remoteAddress: "10.20.3.1",
      payload: {
        email,
        password: "VaultPatientPass!2026",
        firstName: "Nora",
        lastName: "Berger",
        phone: `+4916${String(Math.floor(10000000 + Math.random() * 89999999))}`,
        countryCode: "DE",
      },
    });
    const patUserId = reg.json().user.id as string;
    const patJwt = reg.json().accessToken as string;

    // 3a. Create a real JPEG with embedded EXIF/GPS secret string
    const dirtyJpeg = await sharp({
      create: {
        width: 32,
        height: 32,
        channels: 3,
        background: { r: 29, g: 59, b: 47 },
      },
    })
      .jpeg()
      .withMetadata({
        exif: {
          IFD0: {
            Make: "SYC-EXIF-SECRET-CAMERA",
            ImageDescription: "GPS-HOME-LAT-48.8566",
          },
        },
      })
      .toBuffer();

    expect(dirtyJpeg.toString("latin1")).toContain("GPS-HOME-LAT-48.8566");

    const validUpload = buildMultipartBody(
      "file",
      "panoramic.jpg",
      "image/jpeg",
      dirtyJpeg,
    );
    const uploadRes = await app.inject({
      method: "POST",
      url: "/api/v1/patients/me/medical-files",
      headers: {
        authorization: `Bearer ${patJwt}`,
        "content-type": validUpload.contentType,
      },
      payload: validUpload.payload,
    });
    expect(uploadRes.statusCode).toBe(201);
    const fileId = uploadRes.json().id as string;
    expect(uploadRes.json().scanStatus).toBe("CLEAN");

    // Download back from MinIO via patient 60s pre-signed URL and verify EXIF/GPS is 100% stripped
    const patUrlRes = await app.inject({
      method: "GET",
      url: `/api/v1/patients/me/medical-files/${fileId}/download-url`,
      headers: { authorization: `Bearer ${patJwt}` },
    });
    expect(patUrlRes.statusCode).toBe(200);
    expect(patUrlRes.json().expiresInSeconds).toBe(60);

    const downloadedRes = await fetch(patUrlRes.json().url);
    expect(downloadedRes.status).toBe(200);
    const cleanBytes = Buffer.from(await downloadedRes.arrayBuffer());
    expect(cleanBytes.toString("latin1")).not.toContain("GPS-HOME-LAT-48.8566");
    expect(cleanBytes.toString("latin1")).not.toContain("SYC-EXIF-SECRET-CAMERA");
    const cleanMeta = await sharp(cleanBytes).metadata();
    expect(cleanMeta.format).toBe("jpeg");
    expect(cleanMeta.exif).toBeUndefined();

    // 3b. Reject fake .jpg containing script payload
    const fakeJpg = buildMultipartBody(
      "file",
      "evil.jpg",
      "image/jpeg",
      Buffer.from("<script>alert('xss')</script>", "utf8"),
    );
    const badJpgRes = await app.inject({
      method: "POST",
      url: "/api/v1/patients/me/medical-files",
      headers: {
        authorization: `Bearer ${patJwt}`,
        "content-type": fakeJpg.contentType,
      },
      payload: fakeJpg.payload,
    });
    expect(badJpgRes.statusCode).toBe(422);

    // 3c. Reject PDF containing /JavaScript
    const jsPdf = buildMultipartBody(
      "file",
      "trap.pdf",
      "application/pdf",
      Buffer.from(
        "%PDF-1.4\n1 0 obj << /Type /Catalog /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >> endobj\n%%EOF",
        "utf8",
      ),
    );
    const badPdfRes = await app.inject({
      method: "POST",
      url: "/api/v1/patients/me/medical-files",
      headers: {
        authorization: `Bearer ${patJwt}`,
        "content-type": jsPdf.contentType,
      },
      payload: jsPdf.payload,
    });
    expect(badPdfRes.statusCode).toBe(422);
    expect(badPdfRes.json().code).toBe("UNSAFE_PDF_DIRECTIVE");

    // 3d. Clinic access requires active MEDICAL_FILE_ACCESS + CROSS_BORDER_TRANSFER_KVKK
    const patProfileId = await withDbContext(
      { userId: patUserId, role: "PATIENT" },
      async (tx) => {
        const rows = await tx.execute<{ id: string }>(
          "SELECT syc_current_patient_id() AS id",
        );
        return rows.rows[0]!.id;
      },
    );

    const alderJwt = await loginAndEnrollMfa(
      app,
      "admin@clinic-alder.local",
      "SeedDevPassword!2026",
      "10.20.3.2",
    );
    const birchJwt = await loginAndEnrollMfa(
      app,
      "admin@clinic-birch.local",
      "SeedDevPassword!2026",
      "10.20.3.3",
    );

    // Before consent -> 403
    const beforeConsent = await app.inject({
      method: "GET",
      url: `/api/v1/clinic-portal/patients/${patProfileId}/medical-files/${fileId}/download-url`,
      headers: { authorization: `Bearer ${alderJwt}` },
    });
    expect(beforeConsent.statusCode).toBe(403);

    // Grant MEDICAL_FILE_ACCESS + CROSS_BORDER_TRANSFER_KVKK to Clinic Alder
    const c1 = await app.inject({
      method: "POST",
      url: "/api/v1/patients/me/consents",
      headers: { authorization: `Bearer ${patJwt}` },
      payload: {
        clinicId: SEED_IDS.clinicAlder,
        purpose: "MEDICAL_FILE_ACCESS",
      },
    });
    const consentFileId = c1.json().id as string;

    await app.inject({
      method: "POST",
      url: "/api/v1/patients/me/consents",
      headers: { authorization: `Bearer ${patJwt}` },
      payload: {
        clinicId: SEED_IDS.clinicAlder,
        purpose: "CROSS_BORDER_TRANSFER_KVKK",
      },
    });

    // Clinic Alder succeeds + audit log recorded; Clinic Birch still 403
    const alderUrlRes = await app.inject({
      method: "GET",
      url: `/api/v1/clinic-portal/patients/${patProfileId}/medical-files/${fileId}/download-url`,
      headers: { authorization: `Bearer ${alderJwt}` },
    });
    expect(alderUrlRes.statusCode).toBe(200);
    const alderDownload = await fetch(alderUrlRes.json().url);
    expect(alderDownload.status).toBe(200);

    const birchBlocked = await app.inject({
      method: "GET",
      url: `/api/v1/clinic-portal/patients/${patProfileId}/medical-files/${fileId}/download-url`,
      headers: { authorization: `Bearer ${birchJwt}` },
    });
    expect(birchBlocked.statusCode).toBe(403);

    const accessAudit = await withDbContext(
      { userId: SEED_IDS.adminUser, role: "PLATFORM_ADMIN" },
      async (tx) => {
        const rows = await tx
          .select()
          .from(auditLogs)
          .where(eq(auditLogs.resourceId, fileId))
          .orderBy(desc(auditLogs.createdAt));
        return rows.find(
          (r) =>
            r.action === "MEDICAL_FILE_ACCESSED" &&
            r.clinicId === SEED_IDS.clinicAlder,
        );
      },
    );
    expect(accessAudit).toBeDefined();

    // Revoke MEDICAL_FILE_ACCESS -> immediate 403
    await app.inject({
      method: "DELETE",
      url: `/api/v1/patients/me/consents/${consentFileId}`,
      headers: { authorization: `Bearer ${patJwt}` },
    });
    const afterRevoke = await app.inject({
      method: "GET",
      url: `/api/v1/clinic-portal/patients/${patProfileId}/medical-files/${fileId}/download-url`,
      headers: { authorization: `Bearer ${alderJwt}` },
    });
    expect(afterRevoke.statusCode).toBe(403);
  });

  it("4. Encrypted Messaging, SSE Single-Use Ticket Live Event Delivery & Crypto-Shredding", async () => {
    // Setup patient + match with Clinic Alder + Guide request
    const patEmail = `msg.${randomUUID().slice(0, 8)}@patient-test.local`;
    const reg = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      remoteAddress: "10.20.4.1",
      payload: {
        email: patEmail,
        password: "MessagingPass!2026",
        firstName: "Clara",
        lastName: "Schmidt",
        phone: `+4917${String(Math.floor(10000000 + Math.random() * 89999999))}`,
        preferredLocale: "de",
        countryCode: "DE",
      },
    });
    const patJwt = reg.json().accessToken as string;

    // Guide request (free)
    const guideRes = await app.inject({
      method: "POST",
      url: "/api/v1/patients/me/guide-request",
      headers: { authorization: `Bearer ${patJwt}` },
      payload: { preferredChannel: "WHATSAPP" },
    });
    expect(guideRes.statusCode).toBe(201);
    expect(guideRes.json().guideLanguages).toContain("de");

    await app.inject({
      method: "POST",
      url: "/api/v1/patients/me/qualifications",
      headers: { authorization: `Bearer ${patJwt}` },
      payload: {
        step1TreatmentIntent: "IMPLANTS",
        step2Priorities: ["REMOTE_AFTERCARE"],
        step3BudgetEurMax: 6000,
        step3PreferredTimeline: "NEXT_MONTH",
      },
    });

    const disc = await app.inject({
      method: "POST",
      url: "/api/v1/matches/discover",
      headers: { authorization: `Bearer ${patJwt}` },
      payload: {},
    });
    const alderMatch = (
      disc.json().items as Array<{ id: string; clinicId: string }>
    ).find((m) => m.clinicId === SEED_IDS.clinicAlder)!;

    await app.inject({
      method: "POST",
      url: `/api/v1/matches/${alderMatch.id}/action`,
      headers: { authorization: `Bearer ${patJwt}` },
      payload: { action: "MATCHED" },
    });

    // Get single-use SSE ticket for patient
    const ticketRes = await app.inject({
      method: "POST",
      url: "/api/v1/events/ticket",
      headers: { authorization: `Bearer ${patJwt}` },
    });
    expect(ticketRes.statusCode).toBe(201);
    const sseTicket = ticketRes.json().ticket as string;

    // Open real HTTP SSE stream
    const abortCtrl = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/v1/events/stream?ticket=${sseTicket}`, {
      signal: abortCtrl.signal,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");

    // Reusing the same ticket MUST fail with 401
    const reuseTicketRes = await fetch(
      `${baseUrl}/api/v1/events/stream?ticket=${sseTicket}`,
    );
    expect(reuseTicketRes.status).toBe(401);

    // Read SSE stream chunk until ready + MESSAGE_RECEIVED arrive
    const secretMessageBody =
      "Patient asks about zirconia crown timeline on #26";
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = "";

    try {
      const firstChunk = await reader.read();
      sseBuffer += decoder.decode(firstChunk.value, { stream: true });
      expect(sseBuffer).toContain("event: ready");

      // Clinic Alder sends an encrypted message on this match
      const alderTempAdminId = randomUUID();
      const alderTempEmail = `alder-msg-${randomUUID().slice(0, 8)}@clinic.local`;
      await withDbContext(
        { userId: SEED_IDS.adminUser, role: "PLATFORM_ADMIN" },
        async (tx) => {
          await tx.insert(users).values({
            id: alderTempAdminId,
            role: "CLINIC_ADMIN",
            emailNormalized: alderTempEmail,
            emailBlindIdx: computeBlindIndex(
              alderTempEmail,
              env.SYC_BLIND_INDEX_PEPPER_HEX,
            ),
            passwordHash: await hashPassword("AlderMsgPass!2026"),
          });
          await tx.insert(clinicMembers).values({
            clinicId: SEED_IDS.clinicAlder,
            userId: alderTempAdminId,
            memberRole: "CLINIC_ADMIN",
          });
        },
      );
      const alderJwt = await loginAndEnrollMfa(
        app,
        alderTempEmail,
        "AlderMsgPass!2026",
        "10.20.4.2",
      );

      const sendMsgRes = await app.inject({
        method: "POST",
        url: `/api/v1/matches/${alderMatch.id}/messages`,
        headers: { authorization: `Bearer ${alderJwt}` },
        payload: { body: secretMessageBody },
      });
      expect(sendMsgRes.statusCode).toBe(201);
      expect(sendMsgRes.json().body).toBe(secretMessageBody);

      // Wait for MESSAGE_RECEIVED event on the live SSE stream
      const deadline = Date.now() + 3000;
      while (
        !sseBuffer.includes("event: MESSAGE_RECEIVED") &&
        Date.now() < deadline
      ) {
        const next = await reader.read();
        if (next.done) break;
        sseBuffer += decoder.decode(next.value, { stream: true });
      }
      expect(sseBuffer).toContain("event: MESSAGE_RECEIVED");
      expect(sseBuffer).toContain(alderMatch.id);
    } finally {
      abortCtrl.abort();
      await reader.cancel().catch(() => undefined);
    }

    // Raw DB ciphertext does NOT contain plaintext
    const rawMsgRow = await withDbContext(
      { userId: SEED_IDS.adminUser, role: "PLATFORM_ADMIN" },
      async (tx) => {
        const rows = await tx
          .select()
          .from(messages)
          .where(eq(messages.matchId, alderMatch.id));
        return rows[0]!;
      },
    );
    expect(rawMsgRow.ciphertext).not.toContain("zirconia");

    // Patient reads decrypted message; Clinic Birch CANNOT access it
    const patMsgs = await app.inject({
      method: "GET",
      url: `/api/v1/matches/${alderMatch.id}/messages`,
      headers: { authorization: `Bearer ${patJwt}` },
    });
    expect(patMsgs.statusCode).toBe(200);
    expect(patMsgs.json().items[0].body).toBe(secretMessageBody);

    const birchTempId = randomUUID();
    const birchTempEmail = `birch-msg-${randomUUID().slice(0, 8)}@clinic.local`;
    await withDbContext(
      { userId: SEED_IDS.adminUser, role: "PLATFORM_ADMIN" },
      async (tx) => {
        await tx.insert(users).values({
          id: birchTempId,
          role: "CLINIC_ADMIN",
          emailNormalized: birchTempEmail,
          emailBlindIdx: computeBlindIndex(
            birchTempEmail,
            env.SYC_BLIND_INDEX_PEPPER_HEX,
          ),
          passwordHash: await hashPassword("BirchMsgPass!2026"),
        });
        await tx.insert(clinicMembers).values({
          clinicId: SEED_IDS.clinicBirch,
          userId: birchTempId,
          memberRole: "CLINIC_ADMIN",
        });
      },
    );
    const birchJwt = await loginAndEnrollMfa(
      app,
      birchTempEmail,
      "BirchMsgPass!2026",
      "10.20.4.3",
    );

    const birchSnoop = await app.inject({
      method: "GET",
      url: `/api/v1/matches/${alderMatch.id}/messages`,
      headers: { authorization: `Bearer ${birchJwt}` },
    });
    expect(birchSnoop.statusCode).toBe(404);

    // GDPR forget shreds DEK -> messages become permanently undecryptable
    const forgetRes = await app.inject({
      method: "DELETE",
      url: "/api/v1/patients/me/forget",
      headers: { authorization: `Bearer ${patJwt}` },
    });
    expect(forgetRes.statusCode).toBe(200);

    const envelopeCrypto = new PatientEnvelopeCrypto(
      new LocalMasterKeyProvider(
        env.SYC_MASTER_KEY_HEX,
        env.SYC_MASTER_KEY_VERSION,
      ),
    );
    await expect(
      withDbContext(
        { userId: SEED_IDS.adminUser, role: "PLATFORM_ADMIN" },
        async (tx) =>
          envelopeCrypto.decryptPatientMessage(
            tx,
            rawMsgRow.patientId,
            rawMsgRow.matchId,
            rawMsgRow,
          ),
      ),
    ).rejects.toThrow(PatientDataShreddedError);
  });

  it("5. Media Optimization Artifacts exist in infra/media-dist/ with reduced sizes", () => {
    const distDir = resolve(process.cwd(), "../../infra/media-dist");
    const manifestPath = resolve(distDir, "manifest.json");
    expect(existsSync(manifestPath)).toBe(true);

    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      assets: Array<{
        id: string;
        originalBytes: number;
        outputs: {
          mp4: { file: string; bytes: number };
          webm: { file: string; bytes: number };
          posterWebp: { file: string; bytes: number };
        };
      }>;
    };

    expect(manifest.assets).toHaveLength(2);
    for (const asset of manifest.assets) {
      expect(existsSync(resolve(distDir, asset.outputs.mp4.file))).toBe(true);
      expect(existsSync(resolve(distDir, asset.outputs.webm.file))).toBe(true);
      expect(existsSync(resolve(distDir, asset.outputs.posterWebp.file))).toBe(
        true,
      );
      expect(
        statSync(resolve(distDir, asset.outputs.mp4.file)).size,
      ).toBeLessThan(asset.originalBytes);
      expect(
        statSync(resolve(distDir, asset.outputs.webm.file)).size,
      ).toBeLessThan(asset.originalBytes);
    }
  });
});
