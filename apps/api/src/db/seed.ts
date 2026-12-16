import { and, eq, inArray } from "drizzle-orm";
import { getEnv } from "../config/env.js";
import { hashPassword } from "../security/auth/password.js";
import { closeAppPool, withDbContext } from "./client.js";
import {
  auditLogs,
  b2bPlans,
  clinicAccreditations,
  clinicKnowledgeEntries,
  clinicMedia,
  clinicMembers,
  clinics,
  clinicSubscriptions,
  clinicTreatments,
  guideAssignments,
  matches,
  medicalFiles,
  patientConsents,
  patientGuides,
  patientProfiles,
  qualificationSubmissions,
  treatments,
  users,
} from "./schema.js";
import {
  SEED_IDS as IDS,
  VERIFIED_PARTNER_CLINICS,
} from "./seed-clinics-catalog.js";
import {
  computeBlindIndex,
  LocalMasterKeyProvider,
  PatientEnvelopeCrypto,
} from "../security/crypto/index.js";
import { appendCreditLedgerEntry } from "../billing/credit-ledger.js";

export async function runSeed() {
  const env = getEnv();
  const keyProvider = new LocalMasterKeyProvider(
    env.SYC_MASTER_KEY_HEX,
    env.SYC_MASTER_KEY_VERSION,
  );
  const envelopeCrypto = new PatientEnvelopeCrypto(keyProvider);
  const pepper = env.SYC_BLIND_INDEX_PEPPER_HEX;

  await withDbContext(
    { userId: IDS.adminUser, role: "PLATFORM_ADMIN" },
    async (tx) => {
      // 1. Users
      const seedUsers = [
        {
          id: IDS.adminUser,
          role: "PLATFORM_ADMIN" as const,
          email: "admin@selectyourclinic.local",
        },
        {
          id: IDS.guideUser,
          role: "PATIENT_GUIDE" as const,
          email: "elif@selectyourclinic.local",
        },
        {
          id: IDS.alderAdminUser,
          role: "CLINIC_ADMIN" as const,
          email: "admin@clinic-alder.local",
        },
        {
          id: IDS.birchAdminUser,
          role: "CLINIC_ADMIN" as const,
          email: "admin@clinic-birch.local",
        },
        {
          id: IDS.cedarAdminUser,
          role: "CLINIC_ADMIN" as const,
          email: "admin@clinic-cedar.local",
        },
        {
          id: IDS.hospitadentAdminUser,
          role: "CLINIC_ADMIN" as const,
          email: "admin@hospitadent.local",
        },
        {
          id: IDS.hospitadentStaffUser,
          role: "CLINIC_STAFF" as const,
          email: "staff@hospitadent.local",
        },
        {
          id: IDS.patient1User,
          role: "PATIENT" as const,
          email: "lukas.weber@patient.local",
          phone: "+491701234567",
        },
        {
          id: IDS.patient2User,
          role: "PATIENT" as const,
          email: "claire.moreau@patient.local",
          phone: "+33612345678",
        },
        {
          id: IDS.patient3User,
          role: "PATIENT" as const,
          email: "sofia.benali@patient.local",
          phone: "+33698765432",
        },
      ];

      const devPasswordHash = await hashPassword("SeedDevPassword!2026");

      for (const u of seedUsers) {
        const phoneBlindIdx =
          "phone" in u && u.phone ? computeBlindIndex(u.phone, pepper) : null;
        await tx
          .insert(users)
          .values({
            id: u.id,
            role: u.role,
            emailNormalized: u.email,
            emailBlindIdx: computeBlindIndex(u.email, pepper),
            phoneBlindIdx,
            passwordHash: devPasswordHash,
            isActive: true,
          })
          .onConflictDoUpdate({
            target: users.id,
            set: {
              phoneBlindIdx,
              passwordHash: devPasswordHash,
              isActive: true,
            },
          });
      }

      // 2. Active Testing Clinic Consultant (linked to TEST_CONSULTANT_PHONE)
      await tx
        .insert(patientGuides)
        .values({
          id: IDS.guideProfile,
          userId: IDS.guideUser,
          displayName: env.TEST_CONSULTANT_NAME,
          languages: ["en", "fr", "de", "tr"],
          supportedChannels: ["IN_APP", "CALL", "WHATSAPP", "PORTAL_CHAT"],
          phoneE164: env.TEST_CONSULTANT_PHONE,
          whatsappE164: env.TEST_CONSULTANT_PHONE,
          isAvailable: true,
        })
        .onConflictDoUpdate({
          target: patientGuides.id,
          set: {
            displayName: env.TEST_CONSULTANT_NAME,
            languages: ["en", "fr", "de", "tr"],
            supportedChannels: ["IN_APP", "CALL", "WHATSAPP", "PORTAL_CHAT"],
            phoneE164: env.TEST_CONSULTANT_PHONE,
            whatsappE164: env.TEST_CONSULTANT_PHONE,
            isAvailable: true,
          },
        });

      // 3. Verified Partner Clinics (12 real clinics linked to MinIO syc-public-media/clinics/logos/)
      for (const spec of VERIFIED_PARTNER_CLINICS) {
        await tx
          .insert(clinics)
          .values({
            id: spec.id,
            slug: spec.slug,
            name: spec.name,
            legalName: spec.legalName,
            countryCode: spec.countryCode,
            city: spec.city,
            district: spec.district,
            verificationStatus: "VERIFIED",
            languagesSpoken: spec.languagesSpoken,
            aftercarePolicy: spec.aftercarePolicy,
            logoObjectKey: spec.logoObjectKey,
            logoSurfaceTone: spec.logoSurfaceTone,
          })
          .onConflictDoUpdate({
            target: clinics.id,
            set: {
              slug: spec.slug,
              name: spec.name,
              legalName: spec.legalName,
              city: spec.city,
              district: spec.district,
              verificationStatus: "VERIFIED",
              languagesSpoken: spec.languagesSpoken,
              aftercarePolicy: spec.aftercarePolicy,
              logoObjectKey: spec.logoObjectKey,
              logoSurfaceTone: spec.logoSurfaceTone,
              updatedAt: new Date(),
            },
          });
      }

      // Clinic Members (first 3 tenant admins)
      await tx
        .insert(clinicMembers)
        .values([
          {
            clinicId: IDS.clinicAlder,
            userId: IDS.alderAdminUser,
            memberRole: "CLINIC_ADMIN",
          },
          {
            clinicId: IDS.clinicBirch,
            userId: IDS.birchAdminUser,
            memberRole: "CLINIC_ADMIN",
          },
          {
            clinicId: IDS.clinicCedar,
            userId: IDS.cedarAdminUser,
            memberRole: "CLINIC_ADMIN",
          },
          {
            clinicId: IDS.clinicHospitadent,
            userId: IDS.hospitadentAdminUser,
            memberRole: "CLINIC_ADMIN",
          },
          {
            clinicId: IDS.clinicHospitadent,
            userId: IDS.hospitadentStaffUser,
            memberRole: "CLINIC_STAFF",
          },
        ])
        .onConflictDoNothing();

      // Clinic Accreditations (idempotent per clinic)
      const now = new Date();
      const nextYear = new Date(now.getTime() + 365 * 24 * 3600 * 1000);
      for (const spec of VERIFIED_PARTNER_CLINICS) {
        const existingAccr = await tx
          .select({ id: clinicAccreditations.id })
          .from(clinicAccreditations)
          .where(eq(clinicAccreditations.clinicId, spec.id))
          .limit(1);
        if (existingAccr.length === 0) {
          await tx.insert(clinicAccreditations).values({
            clinicId: spec.id,
            authority: spec.accreditation.authority,
            certificateNumber: spec.accreditation.certificateNumber,
            validFrom: now,
            validUntil: nextYear,
            verifiedByAdminId: IDS.adminUser,
          });
        }
      }

      // 4. Treatments & Offerings
      await tx
        .insert(treatments)
        .values([
          {
            id: IDS.txImplants,
            slug: "dental-implants",
            category: "DENTAL",
            nameEn: "Dental implants",
            descriptionEn: "Replace missing teeth with titanium or zirconia implants",
          },
          {
            id: IDS.txVeneers,
            slug: "veneers-crowns",
            category: "DENTAL",
            nameEn: "Veneers or crowns",
            descriptionEn: "Change tooth shape or colour with porcelain veneers/crowns",
          },
          {
            id: IDS.txFullSmile,
            slug: "full-new-smile",
            category: "DENTAL",
            nameEn: "A full new smile",
            descriptionEn: "Combined restorative and aesthetic plan",
          },
        ])
        .onConflictDoNothing({ target: treatments.id });

      for (const spec of VERIFIED_PARTNER_CLINICS) {
        for (const offering of spec.treatments) {
          await tx
            .insert(clinicTreatments)
            .values({
              clinicId: spec.id,
              treatmentId: offering.treatmentId,
              priceMinEur: offering.priceMinEur,
              priceMaxEur: offering.priceMaxEur,
              stayDaysMin: offering.stayDaysMin,
              stayDaysMax: offering.stayDaysMax,
              visitsCount: offering.visitsCount,
              remoteAftercareIncluded: offering.remoteAftercareIncluded,
            })
            .onConflictDoUpdate({
              target: [clinicTreatments.clinicId, clinicTreatments.treatmentId],
              set: {
                priceMinEur: offering.priceMinEur,
                priceMaxEur: offering.priceMaxEur,
                stayDaysMin: offering.stayDaysMin,
                stayDaysMax: offering.stayDaysMax,
                visitsCount: offering.visitsCount,
                remoteAftercareIncluded: offering.remoteAftercareIncluded,
                isActive: true,
              },
            });
        }
      }

      // Clinic Public Media refs (LOGO synced for all 12 clinics + lobby image on clinicAlder)
      const seedClinicIds = VERIFIED_PARTNER_CLINICS.map((c) => c.id);
      await tx
        .delete(clinicMedia)
        .where(
          and(
            inArray(clinicMedia.clinicId, seedClinicIds),
            eq(clinicMedia.mediaType, "LOGO"),
          ),
        );
      await tx.insert(clinicMedia).values(
        VERIFIED_PARTNER_CLINICS.map((spec) => ({
          clinicId: spec.id,
          bucketName: "syc-public-media",
          objectKey: spec.logoObjectKey,
          mediaType: "LOGO" as const,
          sortOrder: 0,
        })),
      );

      const existingLobbyMedia = await tx
        .select()
        .from(clinicMedia)
        .where(
          and(
            eq(clinicMedia.clinicId, IDS.clinicAlder),
            eq(clinicMedia.mediaType, "IMAGE"),
          ),
        )
        .limit(1);
      if (existingLobbyMedia.length === 0) {
        await tx.insert(clinicMedia).values([
          {
            clinicId: IDS.clinicAlder,
            bucketName: "syc-public-media",
            objectKey: "clinics/clinic-alder/lobby.webp",
            mediaType: "IMAGE",
            sortOrder: 1,
          },
        ]);
      }

      // Enrichable Knowledge Entries (idempotent refresh per seeded clinic)
      await tx
        .delete(clinicKnowledgeEntries)
        .where(inArray(clinicKnowledgeEntries.clinicId, seedClinicIds));
      await tx.insert(clinicKnowledgeEntries).values(
        VERIFIED_PARTNER_CLINICS.flatMap((spec) =>
          spec.knowledgeEntries.map((entry) => ({
            clinicId: spec.id,
            entryType: entry.entryType,
            title: entry.title,
            body: entry.body,
            tags: entry.tags,
            anxietyFriendly: Boolean(entry.anxietyFriendly),
            sedationAvailable: Boolean(entry.sedationAvailable),
            inHouseLab: Boolean(entry.inHouseLab),
            vipTransfer: Boolean(entry.vipTransfer),
            searchText: [
              spec.name,
              spec.district,
              spec.city,
              spec.languagesSpoken.join(" "),
              spec.aftercarePolicy,
              entry.title,
              entry.body,
              entry.tags.join(" "),
            ]
              .join(" ")
              .toLowerCase(),
          })),
        ),
      );

      // 5. B2B Plans, Subscriptions & Credit Ledger
      await tx
        .insert(b2bPlans)
        .values([
          {
            id: IDS.planVerified,
            tier: "VERIFIED",
            monthlyPriceEurCents: 29900,
            includedMonthlyCredits: 5,
            features: { badge: "Verified", priorityTieBreaker: false },
          },
          {
            id: IDS.planGrowth,
            tier: "GROWTH",
            monthlyPriceEurCents: 69900,
            includedMonthlyCredits: 15,
            features: { badge: "Verified", priorityTieBreaker: true },
          },
          {
            id: IDS.planPriority,
            tier: "PRIORITY",
            monthlyPriceEurCents: 129900,
            includedMonthlyCredits: 35,
            features: { badge: "Verified", priorityTieBreaker: true },
          },
        ])
        .onConflictDoNothing({ target: b2bPlans.id });

      const existingSub = await tx
        .select()
        .from(clinicSubscriptions)
        .where(eq(clinicSubscriptions.clinicId, IDS.clinicAlder))
        .limit(1);
      if (existingSub.length === 0) {
        const now = new Date();
        const nextMonth = new Date(now.getTime() + 30 * 24 * 3600 * 1000);
        await tx.insert(clinicSubscriptions).values([
          {
            clinicId: IDS.clinicAlder,
            planId: IDS.planGrowth,
            stripeCustomerId: "cus_seed_alder",
            stripeSubscriptionId: "sub_seed_alder",
            status: "ACTIVE",
            currentPeriodStart: now,
            currentPeriodEnd: nextMonth,
          },
          {
            clinicId: IDS.clinicBirch,
            planId: IDS.planVerified,
            stripeCustomerId: "cus_seed_birch",
            stripeSubscriptionId: "sub_seed_birch",
            status: "ACTIVE",
            currentPeriodStart: now,
            currentPeriodEnd: nextMonth,
          },
          {
            clinicId: IDS.clinicCedar,
            planId: IDS.planVerified,
            stripeCustomerId: "cus_seed_cedar",
            stripeSubscriptionId: "sub_seed_cedar",
            status: "ACTIVE",
            currentPeriodStart: now,
            currentPeriodEnd: nextMonth,
          },
        ]);
      }

      const existingHospSub = await tx
        .select()
        .from(clinicSubscriptions)
        .where(eq(clinicSubscriptions.clinicId, IDS.clinicHospitadent))
        .limit(1);
      if (existingHospSub.length === 0) {
        const now = new Date();
        const nextMonth = new Date(now.getTime() + 30 * 24 * 3600 * 1000);
        await tx.insert(clinicSubscriptions).values({
          clinicId: IDS.clinicHospitadent,
          planId: IDS.planGrowth,
          stripeCustomerId: "cus_seed_hospitadent",
          stripeSubscriptionId: "sub_seed_hospitadent",
          status: "ACTIVE",
          currentPeriodStart: now,
          currentPeriodEnd: nextMonth,
        });
      }

      await appendCreditLedgerEntry(tx, {
        clinicId: IDS.clinicAlder,
        delta: 15,
        reason: "SUBSCRIPTION_GRANT",
        idempotencyKey: "seed:alder:initial-grant:v1",
      });
      await appendCreditLedgerEntry(tx, {
        clinicId: IDS.clinicBirch,
        delta: 10,
        reason: "SUBSCRIPTION_GRANT",
        idempotencyKey: "seed:birch:initial-grant:v1",
      });
      await appendCreditLedgerEntry(tx, {
        clinicId: IDS.clinicCedar,
        delta: 5,
        reason: "SUBSCRIPTION_GRANT",
        idempotencyKey: "seed:cedar:initial-grant:v1",
      });
      await appendCreditLedgerEntry(tx, {
        clinicId: IDS.clinicHospitadent,
        delta: 20,
        reason: "SUBSCRIPTION_GRANT",
        idempotencyKey: "seed:hospitadent:initial-grant:v1",
      });

      // 6. Encrypted Patient Profiles (Envelope Encryption)
      const p1Exists = await tx
        .select({ id: patientProfiles.id })
        .from(patientProfiles)
        .where(eq(patientProfiles.id, IDS.patient1Profile))
        .limit(1);

      if (p1Exists.length === 0) {
        const { plaintextKey: dek1, wrapped: wrapped1 } =
          await envelopeCrypto.generateWrappedForPatient(IDS.patient1Profile);
        const enc1 = envelopeCrypto.encryptPhiWithDek(IDS.patient1Profile, dek1, {
          firstName: "Lukas",
          lastName: "Weber",
          phone: "+491701234567",
          medicalNotes: "Missing upper left molar #26, seeking implant",
          dentalHistory: "Root canal in 2021, no periodontal disease",
          allergies: "None reported",
        });
        dek1.fill(0);

        await tx.insert(patientProfiles).values({
          id: IDS.patient1Profile,
          userId: IDS.patient1User,
          ...enc1,
          phoneBlindIdx: computeBlindIndex("+491701234567", pepper),
          preferredLocale: "de",
          countryCode: "DE",
        });

        await envelopeCrypto.saveWrappedPatientKey(
          tx,
          IDS.patient1Profile,
          wrapped1,
        );
      }

      const p2Exists = await tx
        .select({ id: patientProfiles.id })
        .from(patientProfiles)
        .where(eq(patientProfiles.id, IDS.patient2Profile))
        .limit(1);

      if (p2Exists.length === 0) {
        const { plaintextKey: dek2, wrapped: wrapped2 } =
          await envelopeCrypto.generateWrappedForPatient(IDS.patient2Profile);
        const enc2 = envelopeCrypto.encryptPhiWithDek(IDS.patient2Profile, dek2, {
          firstName: "Claire",
          lastName: "Moreau",
          phone: "+33612345678",
          medicalNotes: "Unsure between whitening and conservative veneers",
          dentalHistory: "Healthy gums, minor enamel wear",
          allergies: "Penicillin",
        });
        dek2.fill(0);

        await tx.insert(patientProfiles).values({
          id: IDS.patient2Profile,
          userId: IDS.patient2User,
          ...enc2,
          phoneBlindIdx: computeBlindIndex("+33612345678", pepper),
          preferredLocale: "fr",
          countryCode: "FR",
        });

        await envelopeCrypto.saveWrappedPatientKey(
          tx,
          IDS.patient2Profile,
          wrapped2,
        );
      }

      const p3Exists = await tx
        .select({ id: patientProfiles.id })
        .from(patientProfiles)
        .where(eq(patientProfiles.id, IDS.patient3Profile))
        .limit(1);

      if (p3Exists.length === 0) {
        const { plaintextKey: dek3, wrapped: wrapped3 } =
          await envelopeCrypto.generateWrappedForPatient(IDS.patient3Profile);
        const enc3 = envelopeCrypto.encryptPhiWithDek(IDS.patient3Profile, dek3, {
          firstName: "Sofia",
          lastName: "Benali",
          phone: "+33698765432",
          medicalNotes: "Unsure whether implants or bridge is best, anxious about travel",
          dentalHistory: "One missing premolar #15, mild dental anxiety",
          allergies: "None",
        });
        dek3.fill(0);

        await tx.insert(patientProfiles).values({
          id: IDS.patient3Profile,
          userId: IDS.patient3User,
          ...enc3,
          phoneBlindIdx: computeBlindIndex("+33698765432", pepper),
          preferredLocale: "fr",
          countryCode: "FR",
        });

        await envelopeCrypto.saveWrappedPatientKey(
          tx,
          IDS.patient3Profile,
          wrapped3,
        );
      }

      // 7. 4-Step Qualification Submissions
      await tx
        .insert(qualificationSubmissions)
        .values([
          {
            id: IDS.qual1,
            patientId: IDS.patient1Profile,
            schemaVersion: 1,
            step1TreatmentIntent: "IMPLANTS",
            step2Priorities: ["TRANSPARENT_PRICING", "REMOTE_AFTERCARE"],
            step3BudgetEurMax: 6000,
            step3PreferredTimeline: "WITHIN_3_MONTHS",
            step4Availability: { preferredDays: ["MON", "WED"] },
            rawAnswers: { step1: "IMPLANTS", notes: "Single upper molar" },
          },
          {
            id: IDS.qual2,
            patientId: IDS.patient2Profile,
            schemaVersion: 1,
            step1TreatmentIntent: "NOT_SURE_YET",
            step2Priorities: ["CONSERVATIVE_CARE", "FRENCH_OR_ENGLISH"],
            step3BudgetEurMax: 5000,
            step3PreferredTimeline: "EXPLORING",
            step4Availability: { preferredDays: ["FRI"] },
            rawAnswers: { step1: "NOT_SURE_YET" },
          },
          {
            id: IDS.qual3,
            patientId: IDS.patient3Profile,
            schemaVersion: 1,
            step1TreatmentIntent: "NOT_SURE_YET",
            step2Priorities: ["ANXIETY_SUPPORT", "REMOTE_AFTERCARE"],
            step3BudgetEurMax: 4200,
            step3PreferredTimeline: "EXPLORING",
            step4Availability: { preferredDays: ["TUE", "THU"] },
            rawAnswers: { step1: "NOT_SURE_YET", notes: "Comparing implant vs bridge gently" },
          },
        ])
        .onConflictDoNothing({ target: qualificationSubmissions.id });

      // 8. Matches (hard separation between suitability_score & boost)
      await tx
        .insert(matches)
        .values([
          {
            id: IDS.matchAlder,
            patientId: IDS.patient1Profile,
            clinicId: IDS.clinicAlder,
            qualificationId: IDS.qual1,
            suitabilityScore: 94,
            visibilityBoostApplied: false,
            fitReasons: [
              { code: "AFTERCARE_DE", label: "Remote check-ups at home" },
              { code: "LANG_DE", label: "German-speaking care team" },
              { code: "STAY_5_7", label: "5–7 days · 2 visits" },
            ],
            state: "MATCHED",
          },
          {
            id: IDS.matchBirch,
            patientId: IDS.patient1Profile,
            clinicId: IDS.clinicBirch,
            qualificationId: IDS.qual1,
            suitabilityScore: 88,
            visibilityBoostApplied: false,
            fitReasons: [
              { code: "VIDEO_CHECKUPS", label: "Structured video check-ups" },
              { code: "BUDGET_FIT", label: "Aligned with your target budget range" },
            ],
            state: "SAVED",
          },
          {
            id: IDS.matchCedar,
            patientId: IDS.patient2Profile,
            clinicId: IDS.clinicCedar,
            qualificationId: IDS.qual2,
            suitabilityScore: 82,
            visibilityBoostApplied: false,
            fitReasons: [
              { code: "LANG_FR", label: "French-speaking coordinator" },
              { code: "JCI", label: "JCI accredited facility" },
            ],
            state: "DISCOVERED",
          },
          {
            id: IDS.matchHospitadentClaire,
            patientId: IDS.patient2Profile,
            clinicId: IDS.clinicHospitadent,
            qualificationId: IDS.qual2,
            suitabilityScore: 93,
            visibilityBoostApplied: false,
            fitReasons: [
              { code: "LANG_FR", label: "French-speaking hospital desk" },
              { code: "CONSERVATIVE", label: "Conservative option exploration" },
              { code: "BUDGET_FIT", label: "Transparent €2,400–€3,400 indicative range" },
            ],
            state: "MATCHED",
          },
          {
            id: IDS.matchHospitadentSofia,
            patientId: IDS.patient3Profile,
            clinicId: IDS.clinicHospitadent,
            qualificationId: IDS.qual3,
            suitabilityScore: 89,
            visibilityBoostApplied: false,
            fitReasons: [
              { code: "BUDGET_FIT", label: "Transparent €2,900–€4,100 implant range" },
              { code: "AFTERCARE_FR", label: "Multilingual aftercare desk" },
            ],
            state: "MATCHED",
          },
        ])
        .onConflictDoNothing({ target: matches.id });

      // 9. Granular Consents & Medical File Metadata
      const existingConsent = await tx
        .select()
        .from(patientConsents)
        .where(eq(patientConsents.patientId, IDS.patient1Profile))
        .limit(1);

      if (existingConsent.length === 0) {
        await tx.insert(patientConsents).values([
          {
            patientId: IDS.patient1Profile,
            clinicId: IDS.clinicAlder,
            purpose: "MEDICAL_FILE_ACCESS",
            ipHash: computeBlindIndex("127.0.0.1", pepper),
            userAgentHash: computeBlindIndex("seed-client", pepper),
          },
          {
            patientId: IDS.patient1Profile,
            clinicId: IDS.clinicAlder,
            purpose: "CROSS_BORDER_TRANSFER_KVKK",
            ipHash: computeBlindIndex("127.0.0.1", pepper),
            userAgentHash: computeBlindIndex("seed-client", pepper),
          },
        ]);
      }

      await tx
        .insert(medicalFiles)
        .values({
          id: IDS.medicalFile1,
          patientId: IDS.patient1Profile,
          bucketName: "syc-medical-vault",
          objectKey: `patients/${IDS.patient1Profile}/panoramic-xray-sample.jpg`,
          sha256: "a".repeat(64),
          mimeType: "image/jpeg",
          sizeBytes: 245760,
          scanStatus: "CLEAN",
        })
        .onConflictDoNothing({ target: medicalFiles.id });

      // 10. Guide Assignment (Elif -> Lukas + Sofia) & Audit Log
      const existingAssignment = await tx
        .select()
        .from(guideAssignments)
        .where(eq(guideAssignments.patientId, IDS.patient1Profile))
        .limit(1);

      if (existingAssignment.length === 0) {
        await tx.insert(guideAssignments).values({
          patientId: IDS.patient1Profile,
          guideId: IDS.guideProfile,
          preferredChannel: "WHATSAPP",
          status: "ACTIVE",
        });

        await tx.insert(auditLogs).values({
          actorUserId: IDS.adminUser,
          actorRole: "PLATFORM_ADMIN",
          action: "DB_SEED_COMPLETED",
          resourceType: "system",
          metadata: { clinicsCount: 12, patientsCount: 3, guidesCount: 1 },
        });
      }

      const existingSofiaAssignment = await tx
        .select()
        .from(guideAssignments)
        .where(eq(guideAssignments.patientId, IDS.patient3Profile))
        .limit(1);
      if (existingSofiaAssignment.length === 0) {
        await tx.insert(guideAssignments).values({
          patientId: IDS.patient3Profile,
          guideId: IDS.guideProfile,
          preferredChannel: "IN_APP",
          status: "ACTIVE",
        });
      }
    },
  );
}

const isDirectRun =
  process.argv[1] !== undefined &&
  process.argv[1].endsWith("seed.ts");

if (isDirectRun) {
  runSeed()
    .then(async () => {
      console.log("[db:seed] Seeded idempotently.");
      await closeAppPool();
    })
    .catch(async (err) => {
      console.error("[db:seed] Failed:", err);
      await closeAppPool();
      process.exit(1);
    });
}
