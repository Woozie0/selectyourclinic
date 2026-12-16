import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { getEnv } from "../src/config/env.js";
import { closeAppPool, withDbContext } from "../src/db/client.js";
import { patientProfiles, users } from "../src/db/schema.js";
import { runSeed } from "../src/db/seed.js";
import { closeValkey, getValkey } from "../src/infra/valkey.js";
import { cleanupSyntheticTestFixtures } from "./helpers/test-cleanup.js";

function randomFrenchE164(): string {
  return `+336${String(Math.floor(10000000 + Math.random() * 89999999))}`;
}

describe("Phase 9 (Étape 1 Backend) — Phone-First Auth (6-Char Min, Optional Email) & Pre-Match Clinic Pricing Lock", () => {
  const env = getEnv();
  let app: FastifyInstance;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await runSeed();
    await getValkey().flushdb();
    app = await buildApp({ env });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await cleanupSyntheticTestFixtures({
      extraUserIds: createdUserIds,
      resetTotpForSeededUsers: true,
    });
    await closeValkey();
    await closeAppPool();
  });

  it("1. Phone-first patient signup succeeds with 6-char password & NO email -> shouldPromptForEmail=true, DEK-encrypted PHI, and rejects <6-char or duplicate phone", async () => {
    const rawPhoneDigits = String(
      Math.floor(10000000 + Math.random() * 89999999),
    );
    const formattedPhone = `+33 6 ${rawPhoneDigits.slice(0, 2)} ${rawPhoneDigits.slice(2, 4)} ${rawPhoneDigits.slice(4, 6)} ${rawPhoneDigits.slice(6, 8)}`;
    const expectedE164 = `+336${rawPhoneDigits}`;

    // Reject <6 chars password
    const tooShortRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      remoteAddress: "10.90.1.1",
      payload: {
        firstName: "Karim",
        lastName: "Haddad",
        phone: expectedE164,
        password: "12345",
      },
    });
    expect(tooShortRes.statusCode).toBe(400);

    // Succeed with 6-character password and NO email
    const regRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      remoteAddress: "10.90.1.2",
      payload: {
        firstName: "Karim",
        lastName: "Haddad",
        phone: formattedPhone,
        password: "Syc6Ch", // exact 6 characters
        preferredLocale: "fr",
        countryCode: "FR",
      },
    });
    expect(regRes.statusCode).toBe(201);
    const regBody = regRes.json();
    createdUserIds.push(regBody.user.id as string);

    expect(regBody.accessToken).toBeTruthy();
    expect(regBody.user.role).toBe("PATIENT");
    expect(regBody.user.firstName).toBe("Karim");
    expect(regBody.user.lastName).toBe("Haddad");
    expect(regBody.user.phone).toBe(expectedE164);
    expect(regBody.user.email).toBeNull();
    expect(regBody.user.emailNotificationsOptIn).toBe(false);
    expect(regBody.user.shouldPromptForEmail).toBe(true);

    // Verify GET /api/v1/auth/me & GET /api/v1/patients/me/profile
    const meRes = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${regBody.accessToken}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json()).toMatchObject({
      id: regBody.user.id,
      role: "PATIENT",
      firstName: "Karim",
      lastName: "Haddad",
      phone: expectedE164,
      email: null,
      emailNotificationsOptIn: false,
      shouldPromptForEmail: true,
    });

    const profileRes = await app.inject({
      method: "GET",
      url: "/api/v1/patients/me/profile",
      headers: { authorization: `Bearer ${regBody.accessToken}` },
    });
    expect(profileRes.statusCode).toBe(200);
    expect(profileRes.json()).toMatchObject({
      firstName: "Karim",
      lastName: "Haddad",
      phone: expectedE164,
      email: null,
      emailNotificationsOptIn: false,
      shouldPromptForEmail: true,
    });

    // Verify PHI is strictly DEK-encrypted at rest in PostgreSQL (never plaintext)
    await withDbContext(
      {
        userId: "10000000-0000-4000-8000-000000000001",
        role: "PLATFORM_ADMIN",
      },
      async (tx) => {
        const [u] = await tx
          .select()
          .from(users)
          .where(eq(users.id, regBody.user.id));
        expect(u!.emailNormalized).toBeNull();
        expect(u!.emailBlindIdx).toBeNull();
        expect(u!.phoneBlindIdx).toBeTruthy();
        expect(u!.phoneBlindIdx).not.toContain(rawPhoneDigits);

        const [p] = await tx
          .select()
          .from(patientProfiles)
          .where(eq(patientProfiles.userId, regBody.user.id));
        expect(p!.firstNameEnc).not.toContain("Karim");
        expect(p!.lastNameEnc).not.toContain("Haddad");
        expect(p!.phoneEnc).toBeTruthy();
        expect(p!.phoneEnc).not.toContain(rawPhoneDigits);
      },
    );

    // Duplicate phone registration -> 409 PHONE_ALREADY_REGISTERED
    const dupPhoneRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      remoteAddress: "10.90.1.3",
      payload: {
        firstName: "Other",
        lastName: "Person",
        phone: expectedE164,
        password: "Syc6Ch",
      },
    });
    expect(dupPhoneRes.statusCode).toBe(409);
    expect(dupPhoneRes.json().code).toBe("PHONE_ALREADY_REGISTERED");
  });

  it("2. Unified phone login (6-char password), post-signup PATCH /patients/me/email (dismiss + add email + opt-in), and dual login by email OR phone", async () => {
    const phone = randomFrenchE164();
    const password = "6Chars";

    const regRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      remoteAddress: "10.90.2.1",
      payload: {
        firstName: "Yasmine",
        lastName: "Bensaid",
        phone,
        password,
        preferredLocale: "fr",
        countryCode: "FR",
      },
    });
    expect(regRes.statusCode).toBe(201);
    const userId = regRes.json().user.id as string;
    createdUserIds.push(userId);

    // 1) Login using phone + 6-char password
    const phoneLoginRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: "10.90.2.2",
      payload: {
        identifier: phone,
        password,
      },
    });
    expect(phoneLoginRes.statusCode).toBe(200);
    const phoneJwt = phoneLoginRes.json().accessToken as string;
    expect(phoneLoginRes.json().user.shouldPromptForEmail).toBe(true);

    // 2) Dismiss email prompt without adding email -> shouldPromptForEmail becomes false while email stays null
    const dismissRes = await app.inject({
      method: "PATCH",
      url: "/api/v1/patients/me/email",
      headers: { authorization: `Bearer ${phoneJwt}` },
      payload: { dismissed: true },
    });
    expect(dismissRes.statusCode).toBe(200);
    expect(dismissRes.json()).toEqual({
      email: null,
      emailNotificationsOptIn: false,
      shouldPromptForEmail: false,
    });

    // 3) Later add email + emailNotificationsOptIn: true via PATCH /api/v1/patients/me/email
    const addedEmail = `yasmine.${randomUUID().slice(0, 8)}@patient-test.local`;
    const addEmailRes = await app.inject({
      method: "PATCH",
      url: "/api/v1/patients/me/email",
      headers: { authorization: `Bearer ${phoneJwt}` },
      payload: {
        email: addedEmail,
        emailNotificationsOptIn: true,
      },
    });
    expect(addEmailRes.statusCode).toBe(200);
    expect(addEmailRes.json()).toEqual({
      email: addedEmail,
      emailNotificationsOptIn: true,
      shouldPromptForEmail: false,
    });

    // 4) Login succeeds via email AND still succeeds via phone
    const emailLoginRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: "10.90.2.3",
      payload: {
        identifier: addedEmail,
        password,
      },
    });
    expect(emailLoginRes.statusCode).toBe(200);
    expect(emailLoginRes.json().user.email).toBe(addedEmail);
    expect(emailLoginRes.json().user.phone).toBe(phone);
    expect(emailLoginRes.json().user.emailNotificationsOptIn).toBe(true);
    expect(emailLoginRes.json().user.shouldPromptForEmail).toBe(false);

    const phoneLoginAgainRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: "10.90.2.4",
      payload: {
        identifier: phone,
        password,
      },
    });
    expect(phoneLoginAgainRes.statusCode).toBe(200);
    expect(phoneLoginAgainRes.json().user.id).toBe(userId);

    // 5) PostgreSQL CHECK constraint guarantees non-PATIENT roles CANNOT have NULL email
    let constraintBlocked = false;
    try {
      await withDbContext(
        {
          userId: "10000000-0000-4000-8000-000000000001",
          role: "PLATFORM_ADMIN",
        },
        async (tx) => {
          await tx.insert(users).values({
            id: randomUUID(),
            role: "CLINIC_ADMIN",
            emailNormalized: null,
            emailBlindIdx: null,
            passwordHash: "dummy",
            isActive: true,
          });
        },
      );
    } catch {
      constraintBlocked = true;
    }
    expect(constraintBlocked).toBe(true);
  });

  it("3. Zero Pre-Match Price Leakage across /clinics, /concierge/message, /matches/discover, /matches/compare & Selective Unlock ONLY for MATCHED clinic", async () => {
    // A. Anonymous public clinics catalog & single clinic detail -> pricingLocked=true, zero priceMinEur/priceMaxEur
    const pubClinicsRes = await app.inject({
      method: "GET",
      url: "/api/v1/clinics",
      remoteAddress: "10.90.3.1",
    });
    expect(pubClinicsRes.statusCode).toBe(200);
    const pubClinicsRaw = pubClinicsRes.body;
    expect(pubClinicsRaw).not.toContain("priceMinEur");
    expect(pubClinicsRaw).not.toContain("priceMaxEur");
    const pubClinics = pubClinicsRes.json().items as Array<{
      id: string;
      slug: string;
      pricingLocked: boolean;
      logoUrl: string | null;
      treatments: Array<{ pricingLocked: boolean; stayDaysMin: number }>;
    }>;
    expect(pubClinics.length).toBeGreaterThanOrEqual(12);
    for (const c of pubClinics) {
      expect(c.pricingLocked).toBe(true);
      for (const t of c.treatments) {
        expect(t.pricingLocked).toBe(true);
        expect(t.stayDaysMin).toBeGreaterThan(0);
      }
    }

    const sampleSlug = pubClinics[0]!.slug;
    const pubDetailRes = await app.inject({
      method: "GET",
      url: `/api/v1/clinics/${sampleSlug}`,
      remoteAddress: "10.90.3.1",
    });
    expect(pubDetailRes.statusCode).toBe(200);
    expect(pubDetailRes.body).not.toContain("priceMinEur");
    expect(pubDetailRes.body).not.toContain("priceMaxEur");
    expect(pubDetailRes.json().pricingLocked).toBe(true);

    // B. Guest Concierge query (with budget) uses budget internally for scoring, but leaks ZERO clinic prices in cards or text
    const guestConciergeRes = await app.inject({
      method: "POST",
      url: "/api/v1/concierge/message",
      remoteAddress: "10.90.3.2",
      payload: {
        message:
          "Bonjour, je cherche des implants dentaires à Istanbul avec un budget de 4500 euros et une équipe francophone",
        locale: "fr",
      },
    });
    expect(guestConciergeRes.statusCode).toBe(200);
    expect(guestConciergeRes.body).not.toContain("priceMinEur");
    expect(guestConciergeRes.body).not.toContain("priceMaxEur");
    const guestConciergeBody = guestConciergeRes.json();
    expect(guestConciergeBody.extractedCriteria.budgetMaxEur).toBe(4500);
    // Reply must never quote any euro clinic price before matching
    expect(guestConciergeBody.reply).not.toMatch(/€|\b\d{3,5}\s*euros?\b/i);
    for (const card of guestConciergeBody.recommendedClinics) {
      expect(card.pricingLocked).toBe(true);
      expect(card.indicativeRange.pricingLocked).toBe(true);
      expect("priceMinEur" in card.indicativeRange).toBe(false);
      expect("priceMaxEur" in card.indicativeRange).toBe(false);
      for (const reason of card.fitReasons) {
        expect(reason.label).not.toMatch(/€|\bEUR\b/i);
      }
    }

    // C. Register phone-first patient, complete qualification, and run POST /api/v1/matches/discover
    const patReg = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      remoteAddress: "10.90.3.3",
      payload: {
        firstName: "Lucas",
        lastName: " Garnier",
        phone: randomFrenchE164(),
        password: "6ChPwd",
        preferredLocale: "fr",
        countryCode: "FR",
      },
    });
    expect(patReg.statusCode).toBe(201);
    createdUserIds.push(patReg.json().user.id as string);
    const patJwt = patReg.json().accessToken as string;

    const qualRes = await app.inject({
      method: "POST",
      url: "/api/v1/patients/me/qualifications",
      headers: { authorization: `Bearer ${patJwt}` },
      payload: {
        step1TreatmentIntent: "IMPLANTS",
        step2Priorities: ["TRANSPARENT_PRICING", "REMOTE_AFTERCARE"],
        step3BudgetEurMax: 5000,
        step3PreferredTimeline: "WITHIN_3_MONTHS",
      },
    });
    expect(qualRes.statusCode).toBe(201);

    const discoverRes = await app.inject({
      method: "POST",
      url: "/api/v1/matches/discover",
      headers: { authorization: `Bearer ${patJwt}` },
      payload: { limit: 10, offset: 0 },
    });
    expect(discoverRes.statusCode).toBe(200);
    expect(discoverRes.body).not.toContain("priceMinEur");
    expect(discoverRes.body).not.toContain("priceMaxEur");

    const discoveredItems = discoverRes.json().items as Array<{
      id: string;
      clinicId: string;
      clinicSlug: string;
      state: string;
      pricingLocked: boolean;
      fitReasons: Array<{ code: string; label: string }>;
      indicativeRange: Record<string, unknown> | null;
    }>;
    expect(discoveredItems.length).toBeGreaterThanOrEqual(2);
    for (const item of discoveredItems) {
      expect(item.state).toBe("DISCOVERED");
      expect(item.pricingLocked).toBe(true);
      expect("priceMinEur" in (item.indicativeRange ?? {})).toBe(false);
      expect("priceMaxEur" in (item.indicativeRange ?? {})).toBe(false);
      for (const reason of item.fitReasons) {
        expect(reason.label).not.toMatch(/€|\bEUR\b/i);
      }
    }

    const matchA = discoveredItems[0]!;
    const matchB = discoveredItems[1]!;

    // Saving matchB (SAVED is still pre-match!) keeps pricingLocked=true
    const saveBRes = await app.inject({
      method: "POST",
      url: `/api/v1/matches/${matchB.id}/action`,
      headers: { authorization: `Bearer ${patJwt}` },
      payload: { action: "SAVED" },
    });
    expect(saveBRes.statusCode).toBe(200);

    const preMatchDetailB = await app.inject({
      method: "GET",
      url: `/api/v1/matches/${matchB.id}`,
      headers: { authorization: `Bearer ${patJwt}` },
    });
    expect(preMatchDetailB.statusCode).toBe(200);
    expect(preMatchDetailB.body).not.toContain("priceMinEur");
    expect(preMatchDetailB.json().pricingLocked).toBe(true);

    // D. Officially MATCH with matchA -> unlocks pricing ONLY for matchA's clinic!
    const matchActionRes = await app.inject({
      method: "POST",
      url: `/api/v1/matches/${matchA.id}/action`,
      headers: { authorization: `Bearer ${patJwt}` },
      payload: { action: "MATCHED" },
    });
    expect(matchActionRes.statusCode).toBe(200);
    expect(matchActionRes.json().state).toBe("MATCHED");

    // 1) GET /api/v1/matches/:matchId unlocks matchA
    const unlockedDetailA = await app.inject({
      method: "GET",
      url: `/api/v1/matches/${matchA.id}`,
      headers: { authorization: `Bearer ${patJwt}` },
    });
    expect(unlockedDetailA.statusCode).toBe(200);
    const detailABody = unlockedDetailA.json();
    expect(detailABody.pricingLocked).toBe(false);
    expect(detailABody.indicativeRange.pricingLocked).toBe(false);
    expect(detailABody.indicativeRange.priceMinEur).toBeTypeOf("number");
    expect(detailABody.indicativeRange.priceMaxEur).toBeGreaterThanOrEqual(
      detailABody.indicativeRange.priceMinEur,
    );

    // 2) GET /api/v1/matches/compare?ids=matchA,matchB unlocks matchA ONLY, keeps matchB locked
    const compareRes = await app.inject({
      method: "GET",
      url: `/api/v1/matches/compare?ids=${matchA.id},${matchB.id}`,
      headers: { authorization: `Bearer ${patJwt}` },
    });
    expect(compareRes.statusCode).toBe(200);
    const compareItems = compareRes.json().items as Array<{
      id: string;
      pricingLocked: boolean;
      indicativeRange: Record<string, unknown>;
    }>;
    const comparedA = compareItems.find((i) => i.id === matchA.id)!;
    const comparedB = compareItems.find((i) => i.id === matchB.id)!;

    expect(comparedA.pricingLocked).toBe(false);
    expect(comparedA.indicativeRange.priceMinEur).toBeTypeOf("number");
    expect(comparedA.indicativeRange.priceMaxEur).toBeTypeOf("number");

    expect(comparedB.pricingLocked).toBe(true);
    expect("priceMinEur" in comparedB.indicativeRange).toBe(false);
    expect("priceMaxEur" in comparedB.indicativeRange).toBe(false);

    // 3) GET /api/v1/matches list unlocks matchA ONLY, keeps all DISCOVERED/SAVED clinics locked
    const allMatchesRes = await app.inject({
      method: "GET",
      url: "/api/v1/matches",
      headers: { authorization: `Bearer ${patJwt}` },
    });
    expect(allMatchesRes.statusCode).toBe(200);
    for (const m of allMatchesRes.json().items as Array<{
      id: string;
      pricingLocked: boolean;
      indicativeRange: Record<string, unknown>;
    }>) {
      if (m.id === matchA.id) {
        expect(m.pricingLocked).toBe(false);
        expect(m.indicativeRange.priceMinEur).toBeTypeOf("number");
      } else {
        expect(m.pricingLocked).toBe(true);
        expect("priceMinEur" in m.indicativeRange).toBe(false);
        expect("priceMaxEur" in m.indicativeRange).toBe(false);
      }
    }

    // 4) GET /api/v1/clinics with patient Bearer token unlocks ONLY matchA.clinicId
    const authedClinicsRes = await app.inject({
      method: "GET",
      url: "/api/v1/clinics",
      headers: { authorization: `Bearer ${patJwt}` },
    });
    expect(authedClinicsRes.statusCode).toBe(200);
    for (const c of authedClinicsRes.json().items as Array<{
      id: string;
      pricingLocked: boolean;
      treatments: Array<Record<string, unknown>>;
    }>) {
      if (c.id === matchA.clinicId) {
        expect(c.pricingLocked).toBe(false);
        expect(c.treatments[0]!.priceMinEur).toBeTypeOf("number");
      } else {
        expect(c.pricingLocked).toBe(true);
        expect("priceMinEur" in c.treatments[0]!).toBe(false);
        expect("priceMaxEur" in c.treatments[0]!).toBe(false);
      }
    }
  });
});
