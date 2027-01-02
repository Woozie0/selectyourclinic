import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { and, desc, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import type { AppEnv } from "../../config/env.js";
import { withDbContext } from "../../db/client.js";
import {
  clinics,
  guideAssignments,
  patientConsents,
  patientGuides,
  patientProfiles,
  qualificationSubmissions,
  users,
  userSessions,
} from "../../db/schema.js";
import { publishRealtimeEvent } from "../events/events.service.js";
import { getValkey } from "../../infra/valkey.js";
import { normalizePhoneE164 } from "../../security/auth/phone.js";
import {
  computeBlindIndex,
  PatientDataShreddedError,
  type PatientEnvelopeCrypto,
} from "../../security/crypto/index.js";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import { writeAuditLog } from "../audit/audit.service.js";
import { NULLIFIED_TELEMETRY_FIELDS } from "../../services/clientMetadata.js";

export interface PatientsPluginDeps {
  env: AppEnv;
  envelopeCrypto: PatientEnvelopeCrypto;
  guards: ReturnType<typeof createAuthGuards>;
}

const ProfileResponseSchema = z.object({
  id: z.string().uuid(),
  firstName: z.string(),
  lastName: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  emailNotificationsOptIn: z.boolean(),
  shouldPromptForEmail: z.boolean(),
  medicalNotes: z.string().nullable(),
  dentalHistory: z.string().nullable(),
  allergies: z.string().nullable(),
  preferredLocale: z.string(),
  countryCode: z.string(),
  updatedAt: z.string(),
});

const PatientEmailPreferenceResponseSchema = z.object({
  email: z.string().nullable(),
  emailNotificationsOptIn: z.boolean(),
  shouldPromptForEmail: z.boolean(),
});

const QualificationResponseSchema = z.object({
  id: z.string().uuid(),
  schemaVersion: z.number().int(),
  step1TreatmentIntent: z.enum([
    "IMPLANTS",
    "VENEERS_CROWNS",
    "FULL_SMILE",
    "NOT_SURE_YET",
    "OTHER",
  ]),
  step2Priorities: z.array(z.string()),
  step3BudgetEurMax: z.number().int().nullable(),
  step3PreferredTimeline: z.string(),
  step4Availability: z.record(z.unknown()),
  createdAt: z.string(),
});

const ConsentResponseSchema = z.object({
  id: z.string().uuid(),
  clinicId: z.string().uuid(),
  purpose: z.enum([
    "MEDICAL_FILE_ACCESS",
    "CROSS_BORDER_TRANSFER_KVKK",
    "DIRECT_MESSAGING",
  ]),
  grantedAt: z.string(),
  revokedAt: z.string().nullable(),
});

export function createPatientsRoutes(
  deps: PatientsPluginDeps,
): FastifyPluginAsyncZod {
  return async (app) => {
    const valkey = getValkey();
    const patientOnly = [
      deps.guards.requireAuth,
      deps.guards.requireRoles(["PATIENT"]),
    ];

    // -------------------------------------------------------------------------
    // GET /api/v1/patients/me/profile
    // -------------------------------------------------------------------------
    app.get(
      "/me/profile",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Patients"],
          summary: "Get decrypted PHI profile for authenticated patient",
          response: { 200: ProfileResponseSchema },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const [profile] = await tx
              .select()
              .from(patientProfiles)
              .where(eq(patientProfiles.userId, actor.userId))
              .limit(1);

            if (!profile || profile.deletedAt !== null) {
              throw new NotFoundError("Patient profile not found");
            }

            let phi;
            try {
              phi = await deps.envelopeCrypto.decryptPhi(
                tx,
                profile.id,
                profile,
              );
            } catch (err) {
              if (err instanceof PatientDataShreddedError) {
                throw new NotFoundError("Patient data has been erased");
              }
              throw err;
            }

            const [user] = await tx
              .select({ emailNormalized: users.emailNormalized })
              .from(users)
              .where(eq(users.id, actor.userId))
              .limit(1);

            const email = user?.emailNormalized ?? null;

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PATIENT",
              action: "PATIENT_PROFILE_READ",
              resourceType: "patient_profile",
              resourceId: profile.id,
            });

            return {
              id: profile.id,
              ...phi,
              email,
              emailNotificationsOptIn: profile.emailNotificationsOptIn,
              shouldPromptForEmail:
                email === null && profile.emailPromptDismissedAt === null,
              preferredLocale: profile.preferredLocale,
              countryCode: profile.countryCode,
              updatedAt: profile.updatedAt.toISOString(),
            };
          },
        );
      },
    );

    // -------------------------------------------------------------------------
    // PUT /api/v1/patients/me/profile
    // -------------------------------------------------------------------------
    app.put(
      "/me/profile",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Patients"],
          summary: "Update and envelope-encrypt patient PHI profile",
          body: z.object({
            firstName: z.string().min(1).max(100),
            lastName: z.string().min(1).max(100),
            phone: z.string().min(5).max(30).nullable().optional(),
            medicalNotes: z.string().max(4000).nullable().optional(),
            dentalHistory: z.string().max(4000).nullable().optional(),
            allergies: z.string().max(1000).nullable().optional(),
            preferredLocale: z.enum(["en", "fr", "de", "tr"]).optional(),
            countryCode: z.string().length(2).toUpperCase().optional(),
          }),
          response: { 200: ProfileResponseSchema },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const [profile] = await tx
              .select()
              .from(patientProfiles)
              .where(eq(patientProfiles.userId, actor.userId))
              .limit(1);

            if (!profile || profile.deletedAt !== null) {
              throw new NotFoundError("Patient profile not found");
            }

            const [user] = await tx
              .select({
                emailNormalized: users.emailNormalized,
                emailBlindIdx: users.emailBlindIdx,
              })
              .from(users)
              .where(eq(users.id, actor.userId))
              .limit(1);

            let normalizedPhone: string | null = null;
            if (request.body.phone !== undefined && request.body.phone !== null) {
              normalizedPhone = normalizePhoneE164(request.body.phone);
              if (!normalizedPhone) {
                throw new BadRequestError(
                  "A valid international E.164 phone number is required (e.g. +33612345678)",
                  "INVALID_PHONE_FORMAT",
                );
              }
            } else if (request.body.phone === undefined) {
              try {
                const currentPhi = await deps.envelopeCrypto.decryptPhi(
                  tx,
                  profile.id,
                  profile,
                );
                normalizedPhone = currentPhi.phone;
              } catch {
                normalizedPhone = null;
              }
            }

            if (normalizedPhone === null && !user?.emailBlindIdx) {
              throw new BadRequestError(
                "A phone number is required when no email address is set",
                "IDENTITY_REQUIRED",
              );
            }

            const nextPhoneBlindIdx = normalizedPhone
              ? computeBlindIndex(
                  normalizedPhone,
                  deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
                )
              : null;

            if (nextPhoneBlindIdx) {
              const [conflict] = await tx
                .select({ id: users.id })
                .from(users)
                .where(
                  and(
                    eq(users.phoneBlindIdx, nextPhoneBlindIdx),
                    ne(users.id, actor.userId),
                  ),
                )
                .limit(1);
              if (conflict) {
                throw new ConflictError(
                  "An account with this phone number already exists",
                  "PHONE_ALREADY_REGISTERED",
                );
              }
            }

            const dek = await deps.envelopeCrypto.loadPatientDek(tx, profile.id);
            let encrypted;
            try {
              encrypted = deps.envelopeCrypto.encryptPhiWithDek(
                profile.id,
                dek,
                {
                  firstName: request.body.firstName.trim(),
                  lastName: request.body.lastName.trim(),
                  phone: normalizedPhone,
                  medicalNotes: request.body.medicalNotes ?? null,
                  dentalHistory: request.body.dentalHistory ?? null,
                  allergies: request.body.allergies ?? null,
                },
              );
            } finally {
              dek.fill(0);
            }

            await tx
              .update(users)
              .set({
                phoneBlindIdx: nextPhoneBlindIdx,
                updatedAt: new Date(),
              })
              .where(eq(users.id, actor.userId));

            const [updated] = await tx
              .update(patientProfiles)
              .set({
                ...encrypted,
                phoneBlindIdx: nextPhoneBlindIdx,
                preferredLocale:
                  request.body.preferredLocale ?? profile.preferredLocale,
                countryCode: request.body.countryCode ?? profile.countryCode,
                updatedAt: new Date(),
              })
              .where(eq(patientProfiles.id, profile.id))
              .returning();

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PATIENT",
              action: "PATIENT_PROFILE_UPDATED",
              resourceType: "patient_profile",
              resourceId: profile.id,
            });

            const email = user?.emailNormalized ?? null;

            return {
              id: updated!.id,
              firstName: request.body.firstName.trim(),
              lastName: request.body.lastName.trim(),
              phone: normalizedPhone,
              email,
              emailNotificationsOptIn: updated!.emailNotificationsOptIn,
              shouldPromptForEmail:
                email === null && updated!.emailPromptDismissedAt === null,
              medicalNotes: request.body.medicalNotes ?? null,
              dentalHistory: request.body.dentalHistory ?? null,
              allergies: request.body.allergies ?? null,
              preferredLocale: updated!.preferredLocale,
              countryCode: updated!.countryCode,
              updatedAt: updated!.updatedAt.toISOString(),
            };
          },
        );
      },
    );

    // -------------------------------------------------------------------------
    // PATCH /api/v1/patients/me/email (Post-Signup Email & Opt-In Management)
    // -------------------------------------------------------------------------
    app.patch(
      "/me/email",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Patients"],
          summary:
            "Add/update optional patient email address, toggle email notifications opt-in, or dismiss post-signup prompt",
          body: z
            .object({
              email: z.preprocess(
                (val) =>
                  typeof val === "string" && val.trim() === "" ? null : val,
                z.string().trim().email().max(254).nullable().optional(),
              ),
              emailNotificationsOptIn: z.boolean().optional(),
              dismissed: z.boolean().optional(),
            })
            .refine(
              (body) =>
                body.email !== undefined ||
                body.emailNotificationsOptIn !== undefined ||
                body.dismissed !== undefined,
              {
                message:
                  "At least one of email, emailNotificationsOptIn, or dismissed must be provided",
              },
            ),
          response: { 200: PatientEmailPreferenceResponseSchema },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const [user] = await tx
              .select()
              .from(users)
              .where(eq(users.id, actor.userId))
              .limit(1);

            const [profile] = await tx
              .select()
              .from(patientProfiles)
              .where(eq(patientProfiles.userId, actor.userId))
              .limit(1);

            if (!user || !profile || profile.deletedAt !== null) {
              throw new NotFoundError("Patient profile not found");
            }

            let nextEmail = user.emailNormalized;
            if (request.body.email !== undefined) {
              if (request.body.email === null) {
                if (!user.phoneBlindIdx) {
                  throw new BadRequestError(
                    "Cannot remove email when no phone number is registered",
                    "IDENTITY_REQUIRED",
                  );
                }
                nextEmail = null;
                await tx
                  .update(users)
                  .set({
                    emailNormalized: null,
                    emailBlindIdx: null,
                    updatedAt: new Date(),
                  })
                  .where(eq(users.id, actor.userId));
              } else {
                const emailNormalized = request.body.email.trim().toLowerCase();
                const emailBlindIdx = computeBlindIndex(
                  emailNormalized,
                  deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
                );
                const [conflict] = await tx
                  .select({ id: users.id })
                  .from(users)
                  .where(
                    and(
                      eq(users.emailBlindIdx, emailBlindIdx),
                      ne(users.id, actor.userId),
                    ),
                  )
                  .limit(1);

                if (conflict) {
                  throw new ConflictError(
                    "An account with this email already exists",
                    "EMAIL_ALREADY_REGISTERED",
                  );
                }

                nextEmail = emailNormalized;
                await tx
                  .update(users)
                  .set({
                    emailNormalized,
                    emailBlindIdx,
                    updatedAt: new Date(),
                  })
                  .where(eq(users.id, actor.userId));
              }
            }

            const nextOptIn =
              nextEmail === null
                ? false
                : (request.body.emailNotificationsOptIn ??
                  profile.emailNotificationsOptIn);

            const nextDismissedAt =
              request.body.dismissed === true
                ? new Date()
                : request.body.dismissed === false
                  ? null
                  : profile.emailPromptDismissedAt;

            await tx
              .update(patientProfiles)
              .set({
                emailNotificationsOptIn: nextOptIn,
                emailPromptDismissedAt: nextDismissedAt,
                updatedAt: new Date(),
              })
              .where(eq(patientProfiles.id, profile.id));

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PATIENT",
              action: "PATIENT_EMAIL_UPDATED",
              resourceType: "patient_profile",
              resourceId: profile.id,
              metadata: {
                hasEmail: nextEmail !== null,
                emailNotificationsOptIn: nextOptIn,
                dismissed: Boolean(request.body.dismissed),
              },
            });

            return {
              email: nextEmail,
              emailNotificationsOptIn: nextOptIn,
              shouldPromptForEmail:
                nextEmail === null && nextDismissedAt === null,
            };
          },
        );
      },
    );

    // -------------------------------------------------------------------------
    // POST /api/v1/patients/me/qualifications
    // -------------------------------------------------------------------------
    app.post(
      "/me/qualifications",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Patients"],
          summary: "Submit versioned 4-step qualification questionnaire",
          body: z.object({
            schemaVersion: z.number().int().min(1).default(1),
            step1TreatmentIntent: z.enum([
              "IMPLANTS",
              "VENEERS_CROWNS",
              "FULL_SMILE",
              "NOT_SURE_YET",
              "OTHER",
            ]),
            step2Priorities: z.array(z.string().min(1).max(64)).max(10),
            step3BudgetEurMax: z
              .number()
              .int()
              .min(500)
              .max(100000)
              .nullable()
              .optional(),
            step3PreferredTimeline: z.string().min(1).max(64),
            step4Availability: z.record(z.unknown()).default({}),
            rawAnswers: z.record(z.unknown()).default({}),
          }),
          response: { 201: QualificationResponseSchema },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const created = await withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const [profile] = await tx
              .select({ id: patientProfiles.id })
              .from(patientProfiles)
              .where(eq(patientProfiles.userId, actor.userId))
              .limit(1);

            if (!profile) {
              throw new NotFoundError("Patient profile not found");
            }

            const [inserted] = await tx
              .insert(qualificationSubmissions)
              .values({
                patientId: profile.id,
                schemaVersion: request.body.schemaVersion,
                step1TreatmentIntent: request.body.step1TreatmentIntent,
                step2Priorities: request.body.step2Priorities,
                step3BudgetEurMax: request.body.step3BudgetEurMax ?? null,
                step3PreferredTimeline: request.body.step3PreferredTimeline,
                step4Availability: request.body.step4Availability,
                rawAnswers: request.body.rawAnswers,
              })
              .returning();

            return inserted!;
          },
        );

        return reply.code(201).send({
          id: created.id,
          schemaVersion: created.schemaVersion,
          step1TreatmentIntent: created.step1TreatmentIntent,
          step2Priorities: created.step2Priorities,
          step3BudgetEurMax: created.step3BudgetEurMax,
          step3PreferredTimeline: created.step3PreferredTimeline,
          step4Availability: created.step4Availability,
          createdAt: created.createdAt.toISOString(),
        });
      },
    );

    // -------------------------------------------------------------------------
    // GET /api/v1/patients/me/qualifications
    // -------------------------------------------------------------------------
    app.get(
      "/me/qualifications",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Patients"],
          summary: "List patient qualification submissions",
          response: {
            200: z.object({ items: z.array(QualificationResponseSchema) }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const items = await withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const rows = await tx
              .select()
              .from(qualificationSubmissions)
              .orderBy(desc(qualificationSubmissions.createdAt));

            return rows.map((r) => ({
              id: r.id,
              schemaVersion: r.schemaVersion,
              step1TreatmentIntent: r.step1TreatmentIntent,
              step2Priorities: r.step2Priorities,
              step3BudgetEurMax: r.step3BudgetEurMax,
              step3PreferredTimeline: r.step3PreferredTimeline,
              step4Availability: r.step4Availability,
              createdAt: r.createdAt.toISOString(),
            }));
          },
        );

        return { items };
      },
    );

    // -------------------------------------------------------------------------
    // POST /api/v1/patients/me/consents
    // -------------------------------------------------------------------------
    app.post(
      "/me/consents",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Patients / Consents"],
          summary: "Grant granular consent for a specific verified clinic",
          body: z.object({
            clinicId: z.string().uuid(),
            purpose: z.enum([
              "MEDICAL_FILE_ACCESS",
              "CROSS_BORDER_TRANSFER_KVKK",
              "DIRECT_MESSAGING",
            ]),
          }),
          response: { 201: ConsentResponseSchema },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const created = await withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const [profile] = await tx
              .select({ id: patientProfiles.id })
              .from(patientProfiles)
              .where(eq(patientProfiles.userId, actor.userId))
              .limit(1);

            if (!profile) {
              throw new NotFoundError("Patient profile not found");
            }

            const [clinic] = await tx
              .select({ id: clinics.id })
              .from(clinics)
              .where(eq(clinics.id, request.body.clinicId))
              .limit(1);

            if (!clinic) {
              throw new NotFoundError("Verified clinic not found");
            }

            const [existingActive] = await tx
              .select()
              .from(patientConsents)
              .where(
                and(
                  eq(patientConsents.patientId, profile.id),
                  eq(patientConsents.clinicId, clinic.id),
                  eq(patientConsents.purpose, request.body.purpose),
                  isNull(patientConsents.revokedAt),
                ),
              )
              .limit(1);

            if (existingActive) {
              throw new ConflictError(
                "Active consent already exists for this clinic and purpose",
              );
            }

            const [inserted] = await tx
              .insert(patientConsents)
              .values({
                patientId: profile.id,
                clinicId: clinic.id,
                purpose: request.body.purpose,
                ipHash: computeBlindIndex(
                  request.ip,
                  deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
                ),
                userAgentHash: computeBlindIndex(
                  request.headers["user-agent"] ?? "unknown",
                  deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
                ),
              })
              .returning();

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PATIENT",
              action: "CONSENT_GRANTED",
              resourceType: "patient_consent",
              resourceId: inserted!.id,
              clinicId: clinic.id,
              metadata: { purpose: request.body.purpose },
            });

            return inserted!;
          },
        );

        return reply.code(201).send({
          id: created.id,
          clinicId: created.clinicId,
          purpose: created.purpose,
          grantedAt: created.grantedAt.toISOString(),
          revokedAt: created.revokedAt?.toISOString() ?? null,
        });
      },
    );

    // -------------------------------------------------------------------------
    // GET /api/v1/patients/me/consents
    // -------------------------------------------------------------------------
    app.get(
      "/me/consents",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Patients / Consents"],
          summary: "List patient consent history",
          response: {
            200: z.object({ items: z.array(ConsentResponseSchema) }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const items = await withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const rows = await tx
              .select()
              .from(patientConsents)
              .orderBy(desc(patientConsents.grantedAt));

            return rows.map((r) => ({
              id: r.id,
              clinicId: r.clinicId,
              purpose: r.purpose,
              grantedAt: r.grantedAt.toISOString(),
              revokedAt: r.revokedAt?.toISOString() ?? null,
            }));
          },
        );
        return { items };
      },
    );

    // -------------------------------------------------------------------------
    // DELETE /api/v1/patients/me/consents/:consentId
    // -------------------------------------------------------------------------
    app.delete(
      "/me/consents/:consentId",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Patients / Consents"],
          summary: "Revoke a previously granted clinic consent immediately",
          params: z.object({ consentId: z.string().uuid() }),
          response: { 200: ConsentResponseSchema },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const updated = await withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const [row] = await tx
              .update(patientConsents)
              .set({ revokedAt: new Date() })
              .where(
                and(
                  eq(patientConsents.id, request.params.consentId),
                  isNull(patientConsents.revokedAt),
                ),
              )
              .returning();

            if (!row) {
              throw new NotFoundError("Active consent not found");
            }

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PATIENT",
              action: "CONSENT_REVOKED",
              resourceType: "patient_consent",
              resourceId: row.id,
              clinicId: row.clinicId,
              metadata: { purpose: row.purpose },
            });

            return row;
          },
        );

        return {
          id: updated.id,
          clinicId: updated.clinicId,
          purpose: updated.purpose,
          grantedAt: updated.grantedAt.toISOString(),
          revokedAt: updated.revokedAt?.toISOString() ?? null,
        };
      },
    );

    // -------------------------------------------------------------------------
    // DELETE /api/v1/patients/me/forget (GDPR Art. 17 Crypto-Shredding)
    // -------------------------------------------------------------------------
    app.delete(
      "/me/forget",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Patients"],
          summary: "GDPR Art. 17 Right to Erasure via DEK crypto-shredding",
          response: {
            200: z.object({
              shredded: z.literal(true),
              revokedSessionsCount: z.number().int(),
            }),
          },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;

        const result = await withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const [profile] = await tx
              .select({ id: patientProfiles.id })
              .from(patientProfiles)
              .where(eq(patientProfiles.userId, actor.userId))
              .limit(1);

            if (!profile) {
              throw new NotFoundError("Patient profile not found");
            }

            await deps.envelopeCrypto.cryptoShredPatient(tx, profile.id);

            await tx
              .update(patientProfiles)
              .set({
                firstNameEnc: "[SHREDDED]",
                lastNameEnc: "[SHREDDED]",
                phoneEnc: null,
                phoneBlindIdx: null,
                medicalNotesEnc: null,
                dentalHistoryEnc: null,
                allergiesEnc: null,
                deletedAt: new Date(),
                updatedAt: new Date(),
              })
              .where(eq(patientProfiles.id, profile.id));

            await tx
              .update(patientConsents)
              .set({ revokedAt: new Date() })
              .where(
                and(
                  eq(patientConsents.patientId, profile.id),
                  isNull(patientConsents.revokedAt),
                ),
              );

            await tx
              .update(users)
              .set({
                isActive: false,
                emailNormalized: `erased-${actor.userId}@anonymized.local`,
                emailBlindIdx: computeBlindIndex(
                  `erased-${actor.userId}`,
                  deps.env.SYC_BLIND_INDEX_PEPPER_HEX,
                ),
                phoneBlindIdx: null,
                ...NULLIFIED_TELEMETRY_FIELDS,
                updatedAt: new Date(),
              })
              .where(eq(users.id, actor.userId));

            const revokedSessions = await tx
              .update(userSessions)
              .set({ revokedAt: new Date() })
              .where(
                and(
                  eq(userSessions.userId, actor.userId),
                  isNull(userSessions.revokedAt),
                ),
              )
              .returning({ id: userSessions.id });

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PATIENT",
              action: "PATIENT_CRYPTO_SHREDDED",
              resourceType: "patient_profile",
              resourceId: profile.id,
            });

            return {
              sessionIds: revokedSessions.map((s) => s.id),
            };
          },
        );

        // Immediately invalidate active JWTs in Valkey
        const allSids = new Set([actor.sessionId, ...result.sessionIds]);
        for (const sid of allSids) {
          await valkey.set(`session:revoked:${sid}`, "1", "EX", 900);
        }

        const cookieName = deps.env.COOKIE_SECURE
          ? "__Host-syc_refresh"
          : "syc_refresh";
        const cookiePath = deps.env.COOKIE_SECURE ? "/" : "/api/v1/auth";
        reply.clearCookie(cookieName, {
          httpOnly: true,
          sameSite: "strict",
          secure: deps.env.COOKIE_SECURE,
          path: cookiePath,
        });

        return {
          shredded: true as const,
          revokedSessionsCount: allSids.size,
        };
      },
    );

    // -------------------------------------------------------------------------
    // GET /api/v1/patients/me/guide-request (Current active Patient Guide)
    // -------------------------------------------------------------------------
    app.get(
      "/me/guide-request",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Patients / Guide"],
          summary: "Get current active Patient Guide assignment if any",
          response: {
            200: z.object({
              assignment: z
                .object({
                  assignmentId: z.string().uuid(),
                  guideDisplayName: z.string(),
                  guideLanguages: z.array(z.string()),
                  preferredChannel: z.enum([
                    "IN_APP",
                    "CALL",
                    "WHATSAPP",
                    "PORTAL_CHAT",
                  ]),
                  status: z.enum(["ACTIVE", "CLOSED"]),
                  assignedAt: z.string(),
                })
                .nullable(),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const assignment = await withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const [existing] = await tx
              .select()
              .from(guideAssignments)
              .where(eq(guideAssignments.status, "ACTIVE"))
              .orderBy(desc(guideAssignments.assignedAt))
              .limit(1);

            if (!existing) return null;

            const [guide] = await tx
              .select()
              .from(patientGuides)
              .where(eq(patientGuides.id, existing.guideId))
              .limit(1);

            return {
              assignmentId: existing.id,
              guideDisplayName: guide?.displayName ?? "Patient Guide",
              guideLanguages: guide?.languages ?? ["en"],
              preferredChannel: existing.preferredChannel,
              status: existing.status,
              assignedAt: existing.assignedAt.toISOString(),
            };
          },
        );
        return { assignment };
      },
    );

    // -------------------------------------------------------------------------
    // POST /api/v1/patients/me/guide-request (Free Multilingual Patient Guide)
    // -------------------------------------------------------------------------
    app.post(
      "/me/guide-request",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Patients / Guide"],
          summary:
            "Assign a free multilingual Patient Guide matching the patient language",
          body: z.object({
            preferredChannel: z
              .enum(["IN_APP", "CALL", "WHATSAPP"])
              .default("IN_APP"),
          }),
          response: {
            201: z.object({
              assignmentId: z.string().uuid(),
              guideDisplayName: z.string(),
              guideLanguages: z.array(z.string()),
              preferredChannel: z.enum(["IN_APP", "CALL", "WHATSAPP", "PORTAL_CHAT"]),
              status: z.literal("ACTIVE"),
            }),
          },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const assigned = await withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const [profile] = await tx
              .select({
                id: patientProfiles.id,
                preferredLocale: patientProfiles.preferredLocale,
              })
              .from(patientProfiles)
              .where(eq(patientProfiles.userId, actor.userId))
              .limit(1);

            if (!profile) {
              throw new NotFoundError("Patient profile not found");
            }

            // Check existing active assignment first
            const [existing] = await tx
              .select()
              .from(guideAssignments)
              .where(
                and(
                  eq(guideAssignments.patientId, profile.id),
                  eq(guideAssignments.status, "ACTIVE"),
                ),
              )
              .limit(1);

            const allGuides = await tx
              .select()
              .from(patientGuides)
              .where(eq(patientGuides.isAvailable, true));

            if (allGuides.length === 0) {
              throw new NotFoundError("No patient guides currently available");
            }

            if (existing) {
              const guide =
                allGuides.find((g) => g.id === existing.guideId) ?? allGuides[0]!;
              return {
                assignmentId: existing.id,
                guideUserId: guide.userId,
                guideDisplayName: guide.displayName,
                guideLanguages: guide.languages,
                preferredChannel: existing.preferredChannel,
              };
            }

            const matchedGuide =
              allGuides.find((g) =>
                g.languages.includes(profile.preferredLocale),
              ) ??
              allGuides.find((g) => g.languages.includes("en")) ??
              allGuides[0]!;

            const [created] = await tx
              .insert(guideAssignments)
              .values({
                patientId: profile.id,
                guideId: matchedGuide.id,
                preferredChannel: request.body.preferredChannel,
                status: "ACTIVE",
              })
              .returning();

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PATIENT",
              action: "GUIDE_ASSIGNED",
              resourceType: "guide_assignment",
              resourceId: created!.id,
              metadata: { preferredChannel: request.body.preferredChannel },
            });

            return {
              assignmentId: created!.id,
              guideUserId: matchedGuide.userId,
              guideDisplayName: matchedGuide.displayName,
              guideLanguages: matchedGuide.languages,
              preferredChannel: created!.preferredChannel,
            };
          },
        );

        await publishRealtimeEvent({
          userIds: [actor.userId, assigned.guideUserId],
          type: "GUIDE_ASSIGNED",
          resourceId: assigned.assignmentId,
          summary: {
            guideDisplayName: assigned.guideDisplayName,
            preferredChannel: assigned.preferredChannel,
          },
        });

        return reply.code(201).send({
          assignmentId: assigned.assignmentId,
          guideDisplayName: assigned.guideDisplayName,
          guideLanguages: assigned.guideLanguages,
          preferredChannel: assigned.preferredChannel,
          status: "ACTIVE" as const,
        });
      },
    );
  };
}
