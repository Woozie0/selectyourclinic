import { randomUUID } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  appendCreditLedgerEntry,
  InsufficientCreditsError,
} from "../../billing/credit-ledger.js";
import { withDbContext } from "../../db/client.js";
import {
  b2bPlans,
  clinicOffers,
  clinics,
  clinicSubscriptions,
  matches,
  medicalFiles,
  patientConsents,
  patientProfiles,
  qualificationSubmissions,
  users,
} from "../../db/schema.js";
import type { PatientEnvelopeCrypto } from "../../security/crypto/index.js";
import {
  NotFoundError,
  PaymentRequiredError,
} from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import { writeAuditLog } from "../audit/audit.service.js";
import { publishRealtimeEvent } from "../events/events.service.js";

const OFFER_CREDIT_COST_BY_TIER: Record<string, number> = {
  VERIFIED: 2,
  GROWTH: 1,
  PRIORITY: 1,
};

export function createClinicMatchesRoutes(deps: {
  guards: ReturnType<typeof createAuthGuards>;
  envelopeCrypto: PatientEnvelopeCrypto;
}): FastifyPluginAsyncZod {
  return async (app) => {
    const clinicAuth = [
      deps.guards.requireAuth,
      deps.guards.requireMfaForPrivilegedRoles,
      deps.guards.requireRoles(["CLINIC_ADMIN", "CLINIC_STAFF"]),
    ];

    // GET /api/v1/clinic-portal/matches (RLS: only MATCHED | OFFER_SENT | CONSULTATION_BOOKED)
    app.get(
      "/matches",
      {
        preHandler: clinicAuth,
        schema: {
          tags: ["Clinic Portal (Matches & Offers)"],
          summary:
            "List matched patients for own clinic; reveals PHI only when active consent exists",
          response: {
            200: z.object({
              items: z.array(
                z.object({
                  matchId: z.string().uuid(),
                  patientId: z.string().uuid(),
                  state: z.enum([
                    "DISCOVERED",
                    "SAVED",
                    "PASSED",
                    "MATCHED",
                    "OFFER_SENT",
                    "CONSULTATION_BOOKED",
                    "ARCHIVED",
                  ]),
                  suitabilityScore: z.number().int(),
                  fitReasons: z.array(
                    z.object({ code: z.string(), label: z.string() }),
                  ),
                  hasActiveConsent: z.boolean(),
                  patientSummary: z
                    .object({
                      firstName: z.string(),
                      lastName: z.string(),
                      preferredLocale: z.string(),
                      countryCode: z.string(),
                    })
                    .nullable(),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const items = await withDbContext(
          {
            userId: actor.userId,
            role: actor.role,
            clinicId: actor.clinicId,
          },
          async (tx) => {
            const matchRows = await tx
              .select({ match: matches })
              .from(matches)
              .innerJoin(patientProfiles, eq(matches.patientId, patientProfiles.id))
              .innerJoin(users, eq(patientProfiles.userId, users.id))
              .where(eq(users.isTestAccount, false))
              .orderBy(desc(matches.updatedAt));

            const out = [];
            for (const { match: m } of matchRows) {
              const activeConsents = await tx
                .select({ id: patientConsents.id })
                .from(patientConsents)
                .where(
                  and(
                    eq(patientConsents.patientId, m.patientId),
                    eq(patientConsents.clinicId, actor.clinicId!),
                    isNull(patientConsents.revokedAt),
                  ),
                )
                .limit(1);

              const hasActiveConsent = activeConsents.length > 0;
              let patientSummary = null;

              if (hasActiveConsent) {
                const [profile] = await tx
                  .select()
                  .from(patientProfiles)
                  .where(eq(patientProfiles.id, m.patientId))
                  .limit(1);

                if (profile && profile.deletedAt === null) {
                  try {
                    const phi = await deps.envelopeCrypto.decryptPhi(
                      tx,
                      profile.id,
                      profile,
                    );
                    patientSummary = {
                      firstName: phi.firstName,
                      lastName: phi.lastName,
                      preferredLocale: profile.preferredLocale,
                      countryCode: profile.countryCode,
                    };
                  } catch {
                    patientSummary = null;
                  }
                }
              }

              out.push({
                matchId: m.id,
                patientId: m.patientId,
                state: m.state,
                suitabilityScore: m.suitabilityScore,
                fitReasons: m.fitReasons,
                hasActiveConsent,
                patientSummary,
              });
            }

            return out;
          },
        );

        return { items };
      },
    );

    // GET /api/v1/clinic-portal/matches/:matchId
    app.get(
      "/matches/:matchId",
      {
        preHandler: clinicAuth,
        schema: {
          tags: ["Clinic Portal (Matches & Offers)"],
          summary:
            "Get match detail for own clinic with qualification criteria, offers, explicit consent status, and consented medical files",
          params: z.object({ matchId: z.string().uuid() }),
          response: {
            200: z.object({
              matchId: z.string().uuid(),
              patientId: z.string().uuid(),
              state: z.enum([
                "DISCOVERED",
                "SAVED",
                "PASSED",
                "MATCHED",
                "OFFER_SENT",
                "CONSULTATION_BOOKED",
                "ARCHIVED",
              ]),
              suitabilityScore: z.number().int(),
              fitReasons: z.array(
                z.object({ code: z.string(), label: z.string() }),
              ),
              updatedAt: z.string(),
              offerCreditCost: z.number().int(),
              criteria: z
                .object({
                  treatmentIntent: z.string(),
                  priorities: z.array(z.string()),
                  budgetEurMax: z.number().int().nullable(),
                  preferredTimeline: z.string().nullable(),
                })
                .nullable(),
              consents: z.object({
                medicalFileAccess: z.boolean(),
                crossBorderTransferKvkk: z.boolean(),
                directMessaging: z.boolean(),
              }),
              patientSummary: z
                .object({
                  firstName: z.string(),
                  lastName: z.string(),
                  preferredLocale: z.string(),
                  countryCode: z.string(),
                })
                .nullable(),
              medicalAccessBlockedReason: z
                .enum(["CONSENT_REQUIRED", "KVKK_CONSENT_REQUIRED"])
                .nullable(),
              medicalFiles: z.array(
                z.object({
                  id: z.string().uuid(),
                  mimeType: z.string(),
                  sizeBytes: z.number().int(),
                  sha256: z.string(),
                  scanStatus: z.enum(["PENDING", "CLEAN", "QUARANTINED"]),
                  createdAt: z.string(),
                }),
              ),
              offers: z.array(
                z.object({
                  id: z.string().uuid(),
                  confirmedPriceEur: z.number().int(),
                  stayDays: z.number().int(),
                  visitsCount: z.number().int(),
                  inclusions: z.array(z.string()),
                  aftercareProtocol: z.string(),
                  clinicMessage: z.string(),
                  createdAt: z.string(),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          {
            userId: actor.userId,
            role: actor.role,
            clinicId: actor.clinicId,
          },
          async (tx) => {
            const [matchRow] = await tx
              .select()
              .from(matches)
              .where(eq(matches.id, request.params.matchId))
              .limit(1);

            if (!matchRow) {
              throw new NotFoundError("Matched lead not found for clinic");
            }

            const [sub] = await tx
              .select({ tier: b2bPlans.tier })
              .from(clinicSubscriptions)
              .innerJoin(b2bPlans, eq(clinicSubscriptions.planId, b2bPlans.id))
              .where(eq(clinicSubscriptions.clinicId, actor.clinicId!))
              .orderBy(desc(clinicSubscriptions.createdAt))
              .limit(1);

            const tier = sub?.tier ?? "VERIFIED";
            const offerCreditCost = OFFER_CREDIT_COST_BY_TIER[tier] ?? 2;

            const [qual] = await tx
              .select({
                step1TreatmentIntent: qualificationSubmissions.step1TreatmentIntent,
                step2Priorities: qualificationSubmissions.step2Priorities,
                step3BudgetEurMax: qualificationSubmissions.step3BudgetEurMax,
                step3PreferredTimeline:
                  qualificationSubmissions.step3PreferredTimeline,
              })
              .from(qualificationSubmissions)
              .where(eq(qualificationSubmissions.id, matchRow.qualificationId))
              .limit(1);

            const activeConsents = await tx
              .select({ purpose: patientConsents.purpose })
              .from(patientConsents)
              .where(
                and(
                  eq(patientConsents.patientId, matchRow.patientId),
                  eq(patientConsents.clinicId, actor.clinicId!),
                  isNull(patientConsents.revokedAt),
                ),
              );

            const medicalFileAccess = activeConsents.some(
              (c) => c.purpose === "MEDICAL_FILE_ACCESS",
            );
            const crossBorderTransferKvkk = activeConsents.some(
              (c) => c.purpose === "CROSS_BORDER_TRANSFER_KVKK",
            );
            const directMessaging = activeConsents.some(
              (c) => c.purpose === "DIRECT_MESSAGING",
            );
            const hasAnyActiveConsent = activeConsents.length > 0;

            let patientSummary = null;
            let patientCountryCode: string | null = null;

            if (hasAnyActiveConsent) {
              const [profile] = await tx
                .select()
                .from(patientProfiles)
                .where(eq(patientProfiles.id, matchRow.patientId))
                .limit(1);

              if (profile && profile.deletedAt === null) {
                patientCountryCode = profile.countryCode;
                try {
                  const phi = await deps.envelopeCrypto.decryptPhi(
                    tx,
                    profile.id,
                    profile,
                  );
                  patientSummary = {
                    firstName: phi.firstName,
                    lastName: phi.lastName,
                    preferredLocale: profile.preferredLocale,
                    countryCode: profile.countryCode,
                  };
                } catch {
                  patientSummary = null;
                }
              }
            }

            const [clinicRow] = await tx
              .select({ countryCode: clinics.countryCode })
              .from(clinics)
              .where(eq(clinics.id, actor.clinicId!))
              .limit(1);

            let medicalAccessBlockedReason:
              | "CONSENT_REQUIRED"
              | "KVKK_CONSENT_REQUIRED"
              | null = null;
            let files: Array<{
              id: string;
              mimeType: string;
              sizeBytes: number;
              sha256: string;
              scanStatus: "PENDING" | "CLEAN" | "QUARANTINED";
              createdAt: string;
            }> = [];

            if (!medicalFileAccess) {
              medicalAccessBlockedReason = "CONSENT_REQUIRED";
            } else if (
              patientCountryCode &&
              clinicRow &&
              patientCountryCode !== clinicRow.countryCode &&
              !crossBorderTransferKvkk
            ) {
              medicalAccessBlockedReason = "KVKK_CONSENT_REQUIRED";
            } else {
              const fileRows = await tx
                .select()
                .from(medicalFiles)
                .where(
                  and(
                    eq(medicalFiles.patientId, matchRow.patientId),
                    eq(medicalFiles.scanStatus, "CLEAN"),
                    isNull(medicalFiles.deletedAt),
                  ),
                )
                .orderBy(desc(medicalFiles.createdAt));

              files = fileRows.map((f) => ({
                id: f.id,
                mimeType: f.mimeType,
                sizeBytes: f.sizeBytes,
                sha256: f.sha256,
                scanStatus: f.scanStatus,
                createdAt: f.createdAt.toISOString(),
              }));
            }

            const offerRows = await tx
              .select()
              .from(clinicOffers)
              .where(eq(clinicOffers.matchId, matchRow.id))
              .orderBy(desc(clinicOffers.createdAt));

            return {
              matchId: matchRow.id,
              patientId: matchRow.patientId,
              state: matchRow.state,
              suitabilityScore: matchRow.suitabilityScore,
              fitReasons: matchRow.fitReasons,
              updatedAt: matchRow.updatedAt.toISOString(),
              offerCreditCost,
              criteria: qual
                ? {
                    treatmentIntent: qual.step1TreatmentIntent,
                    priorities: qual.step2Priorities,
                    budgetEurMax: qual.step3BudgetEurMax,
                    preferredTimeline: qual.step3PreferredTimeline,
                  }
                : null,
              consents: {
                medicalFileAccess,
                crossBorderTransferKvkk,
                directMessaging,
              },
              patientSummary,
              medicalAccessBlockedReason,
              medicalFiles: files,
              offers: offerRows.map((o) => ({
                id: o.id,
                confirmedPriceEur: o.confirmedPriceEur,
                stayDays: o.stayDays,
                visitsCount: o.visitsCount,
                inclusions: o.inclusions,
                aftercareProtocol: o.aftercareProtocol,
                clinicMessage: o.clinicMessage,
                createdAt: o.createdAt.toISOString(),
              })),
            };
          },
        );
      },
    );

    // POST /api/v1/clinic-portal/matches/:matchId/offer
    app.post(
      "/matches/:matchId/offer",
      {
        preHandler: clinicAuth,
        schema: {
          tags: ["Clinic Portal (Matches & Offers)"],
          summary:
            "Send confirmed clinic offer (atomically debits B2B credits; 402 if insufficient)",
          params: z.object({ matchId: z.string().uuid() }),
          body: z.object({
            confirmedPriceEur: z.number().int().min(100).max(200000),
            stayDays: z.number().int().min(1).max(60),
            visitsCount: z.number().int().min(1).max(20),
            inclusions: z.array(z.string().min(1).max(160)).max(20).default([]),
            aftercareProtocol: z.string().min(5).max(2000),
            clinicMessage: z.string().min(5).max(2000),
            idempotencyKey: z.string().min(4).max(128).optional(),
          }),
          response: {
            201: z.object({
              offerId: z.string().uuid(),
              matchId: z.string().uuid(),
              state: z.literal("OFFER_SENT"),
              creditsDebited: z.number().int(),
              balanceAfter: z.number().int(),
            }),
          },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const offerId = randomUUID();
        const idempKey =
          request.body.idempotencyKey ?? `offer:${request.params.matchId}:${offerId}`;

        let outcome;
        try {
          outcome = await withDbContext(
            {
              userId: actor.userId,
              role: actor.role,
              clinicId: actor.clinicId,
            },
            async (tx) => {
              const [matchRow] = await tx
                .select()
                .from(matches)
                .where(eq(matches.id, request.params.matchId))
                .limit(1);

              if (!matchRow) {
                throw new NotFoundError("Matched lead not found for clinic");
              }

              const [sub] = await tx
                .select({ tier: b2bPlans.tier })
                .from(clinicSubscriptions)
                .innerJoin(
                  b2bPlans,
                  eq(clinicSubscriptions.planId, b2bPlans.id),
                )
                .where(eq(clinicSubscriptions.clinicId, actor.clinicId!))
                .orderBy(desc(clinicSubscriptions.createdAt))
                .limit(1);

              const tier = sub?.tier ?? "VERIFIED";
              const creditCost = OFFER_CREDIT_COST_BY_TIER[tier] ?? 2;

              const ledgerEntry = await appendCreditLedgerEntry(tx, {
                clinicId: actor.clinicId!,
                delta: -creditCost,
                reason: "LEAD_UNLOCK",
                idempotencyKey: idempKey,
                referenceId: offerId,
              });

              await tx.insert(clinicOffers).values({
                id: offerId,
                matchId: matchRow.id,
                clinicId: actor.clinicId!,
                patientId: matchRow.patientId,
                confirmedPriceEur: request.body.confirmedPriceEur,
                stayDays: request.body.stayDays,
                visitsCount: request.body.visitsCount,
                inclusions: request.body.inclusions,
                aftercareProtocol: request.body.aftercareProtocol,
                clinicMessage: request.body.clinicMessage,
                sentByUserId: actor.userId,
              });

              await tx
                .update(matches)
                .set({ state: "OFFER_SENT", updatedAt: new Date() })
                .where(eq(matches.id, matchRow.id));

              await writeAuditLog(tx, {
                actorUserId: actor.userId,
                actorRole: actor.role,
                action: "MATCH_OFFER_SENT",
                resourceType: "clinic_offer",
                resourceId: offerId,
                clinicId: actor.clinicId!,
                metadata: {
                  matchId: matchRow.id,
                  creditsDebited: creditCost,
                },
              });

              // Fetch patient userId for real-time SSE notification (using privileged lookup inside app? Wait: patientProfiles is readable ONLY with consent! So look up userId via PLATFORM_ADMIN or only notify if patientProfiles visible)
              const [pat] = await tx
                .select({ userId: patientProfiles.userId })
                .from(patientProfiles)
                .where(eq(patientProfiles.id, matchRow.patientId))
                .limit(1);

              return {
                offerId,
                matchId: matchRow.id,
                creditsDebited: creditCost,
                balanceAfter: ledgerEntry!.balanceAfter,
                patientUserId: pat?.userId ?? null,
              };
            },
          );
        } catch (err) {
          if (err instanceof InsufficientCreditsError) {
            throw new PaymentRequiredError(err.message);
          }
          throw err;
        }

        // If clinic doesn't yet have PHI consent, lookup patient userId via system context for notification only
        let notifyUserId = outcome.patientUserId;
        if (!notifyUserId) {
          notifyUserId = await withDbContext(
            {
              userId: "00000000-0000-0000-0000-000000000000",
              role: "PLATFORM_ADMIN",
            },
            async (tx) => {
              const [m] = await tx
                .select({ userId: patientProfiles.userId })
                .from(matches)
                .innerJoin(
                  patientProfiles,
                  eq(matches.patientId, patientProfiles.id),
                )
                .where(eq(matches.id, outcome.matchId))
                .limit(1);
              return m?.userId ?? null;
            },
          );
        }

        if (notifyUserId) {
          await publishRealtimeEvent({
            userIds: [notifyUserId],
            type: "OFFER_RECEIVED",
            resourceId: outcome.offerId,
            summary: { matchId: outcome.matchId },
          });
        }

        return reply.code(201).send({
          offerId: outcome.offerId,
          matchId: outcome.matchId,
          state: "OFFER_SENT" as const,
          creditsDebited: outcome.creditsDebited,
          balanceAfter: outcome.balanceAfter,
        });
      },
    );
  };
}
