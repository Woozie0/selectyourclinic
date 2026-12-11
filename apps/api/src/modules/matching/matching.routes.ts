import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { withDbContext } from "../../db/client.js";
import {
  clinicAccreditations,
  clinicOffers,
  clinics,
  clinicTreatments,
  matches,
  patientProfiles,
  qualificationSubmissions,
  treatments,
} from "../../db/schema.js";
import { BadRequestError, NotFoundError } from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import { resolvePublicMediaUrl } from "../../storage/public-media-url.js";
import {
  computeMatchScore,
  type ActiveBoostInfo,
  type ClinicCatalogCandidate,
} from "./matching.service.js";

const FitReasonSchema = z.object({
  code: z.string(),
  label: z.string(),
});

const MatchCardSchema = z.object({
  id: z.string().uuid(),
  clinicId: z.string().uuid(),
  clinicSlug: z.string(),
  clinicName: z.string(),
  logoUrl: z.string().nullable(),
  logoSurfaceTone: z.enum(["LIGHT", "DARK"]),
  city: z.string(),
  district: z.string(),
  suitabilityScore: z.number().int(),
  visibilityBoostApplied: z.boolean(),
  isFeaturedPartner: z.boolean(),
  fitReasons: z.array(FitReasonSchema),
  state: z.enum([
    "DISCOVERED",
    "SAVED",
    "PASSED",
    "MATCHED",
    "OFFER_SENT",
    "CONSULTATION_BOOKED",
    "ARCHIVED",
  ]),
  indicativeRange: z
    .object({
      priceMinEur: z.number().int(),
      priceMaxEur: z.number().int(),
      stayDaysMin: z.number().int(),
      stayDaysMax: z.number().int(),
      visitsCount: z.number().int(),
      remoteAftercareIncluded: z.boolean(),
      priceConfirmedByClinicDisclaimer: z.string(),
    })
    .nullable(),
});

export function createPatientMatchingRoutes(
  guards: ReturnType<typeof createAuthGuards>,
): FastifyPluginAsyncZod {
  return async (app) => {
    const patientOnly = [
      guards.requireAuth,
      guards.requireRoles(["PATIENT"]),
    ];

    // GET /api/v1/matches (list persisted matches + received clinic offers)
    app.get(
      "/",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Matching (Patient)"],
          summary: "List patient matches and received clinic offers",
          response: {
            200: z.object({
              items: z.array(
                MatchCardSchema.extend({
                  aftercarePolicy: z.string(),
                  languagesSpoken: z.array(z.string()),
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
              ),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const matchRows = await tx
              .select()
              .from(matches)
              .orderBy(desc(matches.updatedAt));

            if (matchRows.length === 0) {
              return { items: [] };
            }

            const clinicIds = Array.from(
              new Set(matchRows.map((m) => m.clinicId)),
            );
            const matchIds = matchRows.map((m) => m.id);

            const clinicRows = await tx
              .select()
              .from(clinics)
              .where(inArray(clinics.id, clinicIds));
            const offeringRows = await tx
              .select()
              .from(clinicTreatments)
              .where(inArray(clinicTreatments.clinicId, clinicIds));
            const offerRows = await tx
              .select()
              .from(clinicOffers)
              .where(inArray(clinicOffers.matchId, matchIds))
              .orderBy(desc(clinicOffers.createdAt));

            const items = matchRows.map((m) => {
              const c = clinicRows.find((row) => row.id === m.clinicId)!;
              const off =
                offeringRows.find((row) => row.clinicId === m.clinicId) ?? null;
              const matchOffers = offerRows
                .filter((o) => o.matchId === m.id)
                .map((o) => ({
                  id: o.id,
                  confirmedPriceEur: o.confirmedPriceEur,
                  stayDays: o.stayDays,
                  visitsCount: o.visitsCount,
                  inclusions: o.inclusions,
                  aftercareProtocol: o.aftercareProtocol,
                  clinicMessage: o.clinicMessage,
                  createdAt: o.createdAt.toISOString(),
                }));

              return {
                id: m.id,
                clinicId: c.id,
                clinicSlug: c.slug,
                clinicName: c.name,
                logoUrl: resolvePublicMediaUrl(c.logoObjectKey),
                logoSurfaceTone: c.logoSurfaceTone,
                city: c.city,
                district: c.district,
                aftercarePolicy: c.aftercarePolicy,
                languagesSpoken: c.languagesSpoken,
                suitabilityScore: m.suitabilityScore,
                visibilityBoostApplied: m.visibilityBoostApplied,
                isFeaturedPartner: m.visibilityBoostApplied,
                fitReasons: m.fitReasons,
                state: m.state,
                indicativeRange: off
                  ? {
                      priceMinEur: off.priceMinEur,
                      priceMaxEur: off.priceMaxEur,
                      stayDaysMin: off.stayDaysMin,
                      stayDaysMax: off.stayDaysMax,
                      visitsCount: off.visitsCount,
                      remoteAftercareIncluded: off.remoteAftercareIncluded,
                      priceConfirmedByClinicDisclaimer:
                        off.priceConfirmedByClinicDisclaimer,
                    }
                  : null,
                offers: matchOffers,
              };
            });

            return { items };
          },
        );
      },
    );

    // POST /api/v1/matches/discover
    app.post(
      "/discover",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Matching (Patient)"],
          summary:
            "Compute explainable clinic matches for patient qualification (100% free)",
          body: z
            .object({
              qualificationId: z.string().uuid().optional(),
              limit: z.number().int().min(1).max(50).default(20),
              offset: z.number().int().min(0).default(0),
            })
            .default({}),
          response: {
            200: z.object({
              qualificationId: z.string().uuid(),
              guideRecommended: z.boolean(),
              items: z.array(MatchCardSchema),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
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

            const qualQuery = request.body.qualificationId
              ? and(
                  eq(qualificationSubmissions.id, request.body.qualificationId),
                  eq(qualificationSubmissions.patientId, profile.id),
                )
              : eq(qualificationSubmissions.patientId, profile.id);

            const [qual] = await tx
              .select()
              .from(qualificationSubmissions)
              .where(qualQuery)
              .orderBy(desc(qualificationSubmissions.createdAt))
              .limit(1);

            if (!qual) {
              throw new NotFoundError(
                "No qualification submission found; complete the 4-step quiz first",
              );
            }

            const verifiedClinics = await tx.select().from(clinics);
            const allOfferings = await tx
              .select({
                clinicId: clinicTreatments.clinicId,
                treatmentId: treatments.id,
                treatmentSlug: treatments.slug,
                treatmentName: treatments.nameEn,
                priceMinEur: clinicTreatments.priceMinEur,
                priceMaxEur: clinicTreatments.priceMaxEur,
                stayDaysMin: clinicTreatments.stayDaysMin,
                stayDaysMax: clinicTreatments.stayDaysMax,
                visitsCount: clinicTreatments.visitsCount,
                remoteAftercareIncluded:
                  clinicTreatments.remoteAftercareIncluded,
                priceConfirmedByClinicDisclaimer:
                  clinicTreatments.priceConfirmedByClinicDisclaimer,
              })
              .from(clinicTreatments)
              .innerJoin(
                treatments,
                eq(clinicTreatments.treatmentId, treatments.id),
              );

            const now = new Date();
            const accrRows = await tx
              .select({ clinicId: clinicAccreditations.clinicId })
              .from(clinicAccreditations)
              .where(gte(clinicAccreditations.validUntil, now));

            const boostsRes = await tx.execute(
              sql`SELECT boost_id, clinic_id, target_treatment_id FROM syc_active_boosts_for_matching()`,
            );
            const boostsByClinic = new Map<string, ActiveBoostInfo>();
            for (const row of boostsRes.rows as Array<{
              boost_id: string;
              clinic_id: string;
              target_treatment_id: string | null;
            }>) {
              boostsByClinic.set(row.clinic_id, {
                boostId: row.boost_id,
                clinicId: row.clinic_id,
                targetTreatmentId: row.target_treatment_id,
              });
            }

            const scored: Array<{
              computed: NonNullable<ReturnType<typeof computeMatchScore>>;
              clinic: (typeof verifiedClinics)[number];
              primaryOffering: (typeof allOfferings)[number] | null;
            }> = [];

            for (const c of verifiedClinics) {
              const clinicOfferings = allOfferings.filter(
                (o) => o.clinicId === c.id,
              );
              const candidate: ClinicCatalogCandidate = {
                clinicId: c.id,
                slug: c.slug,
                name: c.name,
                city: c.city,
                district: c.district,
                verificationStatus: c.verificationStatus,
                languagesSpoken: c.languagesSpoken,
                aftercarePolicy: c.aftercarePolicy,
                activeAccreditationsCount: accrRows.filter(
                  (a) => a.clinicId === c.id,
                ).length,
                offerings: clinicOfferings,
              };

              const computed = computeMatchScore(
                candidate,
                {
                  step1TreatmentIntent: qual.step1TreatmentIntent,
                  step2Priorities: qual.step2Priorities,
                  step3BudgetEurMax: qual.step3BudgetEurMax,
                  preferredLocale: profile.preferredLocale,
                },
                boostsByClinic.get(c.id) ?? null,
              );

              if (computed) {
                scored.push({
                  computed,
                  clinic: c,
                  primaryOffering: clinicOfferings[0] ?? null,
                });
              }
            }

            scored.sort((a, b) => {
              if (b.computed.rankingScore !== a.computed.rankingScore) {
                return b.computed.rankingScore - a.computed.rankingScore;
              }
              if (b.computed.suitabilityScore !== a.computed.suitabilityScore) {
                return b.computed.suitabilityScore - a.computed.suitabilityScore;
              }
              const aHasLogo = a.clinic.logoObjectKey ? 1 : 0;
              const bHasLogo = b.clinic.logoObjectKey ? 1 : 0;
              return bHasLogo - aHasLogo;
            });

            const persistedCards = [];
            for (const item of scored) {
              const [existing] = await tx
                .select()
                .from(matches)
                .where(
                  and(
                    eq(matches.patientId, profile.id),
                    eq(matches.clinicId, item.clinic.id),
                    eq(matches.qualificationId, qual.id),
                  ),
                )
                .limit(1);

              let matchRow;
              if (existing) {
                const [updated] = await tx
                  .update(matches)
                  .set({
                    suitabilityScore: item.computed.suitabilityScore,
                    visibilityBoostApplied:
                      item.computed.visibilityBoostApplied,
                    boostId: item.computed.boostId,
                    fitReasons: item.computed.fitReasons,
                    updatedAt: new Date(),
                  })
                  .where(eq(matches.id, existing.id))
                  .returning();
                matchRow = updated!;
              } else {
                const [inserted] = await tx
                  .insert(matches)
                  .values({
                    patientId: profile.id,
                    clinicId: item.clinic.id,
                    qualificationId: qual.id,
                    suitabilityScore: item.computed.suitabilityScore,
                    visibilityBoostApplied:
                      item.computed.visibilityBoostApplied,
                    boostId: item.computed.boostId,
                    fitReasons: item.computed.fitReasons,
                    state: "DISCOVERED",
                  })
                  .returning();
                matchRow = inserted!;
              }

              persistedCards.push({
                id: matchRow.id,
                clinicId: item.clinic.id,
                clinicSlug: item.clinic.slug,
                clinicName: item.clinic.name,
                logoUrl: resolvePublicMediaUrl(item.clinic.logoObjectKey),
                logoSurfaceTone: item.clinic.logoSurfaceTone,
                city: item.clinic.city,
                district: item.clinic.district,
                suitabilityScore: matchRow.suitabilityScore,
                visibilityBoostApplied: matchRow.visibilityBoostApplied,
                isFeaturedPartner: matchRow.visibilityBoostApplied,
                fitReasons: matchRow.fitReasons,
                state: matchRow.state,
                indicativeRange: item.primaryOffering
                  ? {
                      priceMinEur: item.primaryOffering.priceMinEur,
                      priceMaxEur: item.primaryOffering.priceMaxEur,
                      stayDaysMin: item.primaryOffering.stayDaysMin,
                      stayDaysMax: item.primaryOffering.stayDaysMax,
                      visitsCount: item.primaryOffering.visitsCount,
                      remoteAftercareIncluded:
                        item.primaryOffering.remoteAftercareIncluded,
                      priceConfirmedByClinicDisclaimer:
                        item.primaryOffering.priceConfirmedByClinicDisclaimer,
                    }
                  : null,
              });
            }

            const sliced = persistedCards.slice(
              request.body.offset,
              request.body.offset + request.body.limit,
            );

            return {
              qualificationId: qual.id,
              guideRecommended: qual.step1TreatmentIntent === "NOT_SURE_YET",
              items: sliced,
            };
          },
        );
      },
    );

    // POST /api/v1/matches/:matchId/action (SAVED | PASSED | MATCHED | ARCHIVED — free)
    app.post(
      "/:matchId/action",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Matching (Patient)"],
          summary:
            "Transition match state as patient (Save, Pass, Match, Archive — 100% free)",
          params: z.object({ matchId: z.string().uuid() }),
          body: z.object({
            action: z.enum(["SAVED", "PASSED", "MATCHED", "ARCHIVED"]),
          }),
          response: {
            200: z.object({
              id: z.string().uuid(),
              state: z.enum([
                "DISCOVERED",
                "SAVED",
                "PASSED",
                "MATCHED",
                "OFFER_SENT",
                "CONSULTATION_BOOKED",
                "ARCHIVED",
              ]),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const [existing] = await tx
              .select()
              .from(matches)
              .where(eq(matches.id, request.params.matchId))
              .limit(1);

            if (!existing) {
              throw new NotFoundError("Match not found");
            }

            const allowedFrom = new Map<string, string[]>([
              ["DISCOVERED", ["SAVED", "PASSED", "MATCHED", "ARCHIVED"]],
              ["SAVED", ["PASSED", "MATCHED", "ARCHIVED"]],
              ["PASSED", ["SAVED", "MATCHED", "ARCHIVED"]],
              ["MATCHED", ["ARCHIVED"]],
              ["OFFER_SENT", ["ARCHIVED"]],
            ]);

            const validTargets = allowedFrom.get(existing.state) ?? [];
            if (!validTargets.includes(request.body.action)) {
              throw new BadRequestError(
                `Cannot transition match from ${existing.state} to ${request.body.action}`,
                "INVALID_STATE_TRANSITION",
              );
            }

            const [updated] = await tx
              .update(matches)
              .set({
                state: request.body.action,
                updatedAt: new Date(),
              })
              .where(eq(matches.id, existing.id))
              .returning();

            return {
              id: updated!.id,
              state: updated!.state,
            };
          },
        );
      },
    );

    // GET /api/v1/matches/compare?ids=uuid1,uuid2
    app.get(
      "/compare",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Matching (Patient)"],
          summary: "Compare up to 4 matched clinics side by side",
          querystring: z.object({
            ids: z.string().min(1),
          }),
          response: {
            200: z.object({
              items: z.array(
                MatchCardSchema.extend({
                  aftercarePolicy: z.string(),
                  accreditations: z.array(z.string()),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const ids = request.query.ids
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);

        if (ids.length === 0 || ids.length > 4) {
          throw new BadRequestError(
            "Provide between 1 and 4 match UUIDs in ?ids=",
          );
        }

        const uuidCheck = z.array(z.string().uuid()).safeParse(ids);
        if (!uuidCheck.success) {
          throw new BadRequestError("All ids must be valid UUIDs");
        }

        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const matchRows = await tx
              .select()
              .from(matches)
              .where(inArray(matches.id, uuidCheck.data));

            const clinicIds = matchRows.map((m) => m.clinicId);
            if (clinicIds.length === 0) return { items: [] };

            const clinicRows = await tx
              .select()
              .from(clinics)
              .where(inArray(clinics.id, clinicIds));

            const offeringRows = await tx
              .select()
              .from(clinicTreatments)
              .where(inArray(clinicTreatments.clinicId, clinicIds));

            const accrRows = await tx
              .select()
              .from(clinicAccreditations)
              .where(inArray(clinicAccreditations.clinicId, clinicIds));

            const items = matchRows.map((m) => {
              const clinic = clinicRows.find((c) => c.id === m.clinicId)!;
              const off = offeringRows.find((o) => o.clinicId === m.clinicId) ?? null;
              const accrs = accrRows
                .filter((a) => a.clinicId === m.clinicId)
                .map((a) => a.authority);

              return {
                id: m.id,
                clinicId: clinic.id,
                clinicSlug: clinic.slug,
                clinicName: clinic.name,
                logoUrl: resolvePublicMediaUrl(clinic.logoObjectKey),
                logoSurfaceTone: clinic.logoSurfaceTone,
                city: clinic.city,
                district: clinic.district,
                suitabilityScore: m.suitabilityScore,
                visibilityBoostApplied: m.visibilityBoostApplied,
                isFeaturedPartner: m.visibilityBoostApplied,
                fitReasons: m.fitReasons,
                state: m.state,
                aftercarePolicy: clinic.aftercarePolicy,
                accreditations: accrs,
                indicativeRange: off
                  ? {
                      priceMinEur: off.priceMinEur,
                      priceMaxEur: off.priceMaxEur,
                      stayDaysMin: off.stayDaysMin,
                      stayDaysMax: off.stayDaysMax,
                      visitsCount: off.visitsCount,
                      remoteAftercareIncluded: off.remoteAftercareIncluded,
                      priceConfirmedByClinicDisclaimer:
                        off.priceConfirmedByClinicDisclaimer,
                    }
                  : null,
              };
            });

            return { items };
          },
        );
      },
    );
  };
}
