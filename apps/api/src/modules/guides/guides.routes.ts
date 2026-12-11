import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { withDbContext } from "../../db/client.js";
import {
  clinics,
  guideAssignments,
  matches,
  patientProfiles,
  qualificationSubmissions,
} from "../../db/schema.js";
import type { PatientEnvelopeCrypto } from "../../security/crypto/index.js";
import { NotFoundError } from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import { resolvePublicMediaUrl } from "../../storage/public-media-url.js";
import { writeAuditLog } from "../audit/audit.service.js";

export function createGuidesRoutes(deps: {
  guards: ReturnType<typeof createAuthGuards>;
  envelopeCrypto: PatientEnvelopeCrypto;
}): FastifyPluginAsyncZod {
  return async (app) => {
    const guideOnly = [
      deps.guards.requireAuth,
      deps.guards.requireMfaForPrivilegedRoles,
      deps.guards.requireRoles(["PATIENT_GUIDE"]),
    ];

    app.get(
      "/assignments",
      {
        preHandler: guideOnly,
        schema: {
          tags: ["Patient Guides"],
          summary:
            "List patients explicitly assigned to the authenticated guide (RLS)",
          response: {
            200: z.object({
              items: z.array(
                z.object({
                  assignmentId: z.string().uuid(),
                  patientId: z.string().uuid(),
                  preferredChannel: z.enum([
                    "IN_APP",
                    "CALL",
                    "WHATSAPP",
                    "PORTAL_CHAT",
                  ]),
                  status: z.enum(["ACTIVE", "CLOSED"]),
                  preferredLocale: z.string(),
                  countryCode: z.string(),
                  assignedAt: z.string(),
                  patientFirstName: z.string().nullable(),
                  treatmentIntent: z.string().nullable(),
                  isUnsure: z.boolean(),
                  matchesCount: z.number().int(),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const items = await withDbContext(
          { userId: actor.userId, role: "PATIENT_GUIDE" },
          async (tx) => {
            const rows = await tx
              .select({
                assignmentId: guideAssignments.id,
                patientId: guideAssignments.patientId,
                preferredChannel: guideAssignments.preferredChannel,
                status: guideAssignments.status,
                assignedAt: guideAssignments.assignedAt,
                profile: patientProfiles,
              })
              .from(guideAssignments)
              .innerJoin(
                patientProfiles,
                eq(guideAssignments.patientId, patientProfiles.id),
              )
              .where(isNull(patientProfiles.deletedAt))
              .orderBy(desc(guideAssignments.assignedAt));

            const out = [];
            for (const r of rows) {
              let patientFirstName: string | null = null;
              if (r.profile.deletedAt === null) {
                try {
                  const phi = await deps.envelopeCrypto.decryptPhi(
                    tx,
                    r.patientId,
                    r.profile,
                  );
                  patientFirstName = phi.firstName;
                } catch {
                  patientFirstName = null;
                }
              }

              const [latestQual] = await tx
                .select({
                  step1TreatmentIntent:
                    qualificationSubmissions.step1TreatmentIntent,
                })
                .from(qualificationSubmissions)
                .where(eq(qualificationSubmissions.patientId, r.patientId))
                .orderBy(desc(qualificationSubmissions.createdAt))
                .limit(1);

              const patientMatches = await tx
                .select({ id: matches.id })
                .from(matches)
                .where(eq(matches.patientId, r.patientId));

              const treatmentIntent = latestQual?.step1TreatmentIntent ?? null;

              out.push({
                assignmentId: r.assignmentId,
                patientId: r.patientId,
                preferredChannel: r.preferredChannel,
                status: r.status,
                preferredLocale: r.profile.preferredLocale,
                countryCode: r.profile.countryCode,
                assignedAt: r.assignedAt.toISOString(),
                patientFirstName,
                treatmentIntent,
                isUnsure: treatmentIntent === "NOT_SURE_YET",
                matchesCount: patientMatches.length,
              });
            }

            return out;
          },
        );

        return { items };
      },
    );

    // GET /api/v1/guide/assignments/:assignmentId
    app.get(
      "/assignments/:assignmentId",
      {
        preHandler: guideOnly,
        schema: {
          tags: ["Patient Guides"],
          summary:
            "Get single assigned patient detail, qualification summary, and matches for human accompaniment",
          params: z.object({ assignmentId: z.string().uuid() }),
          response: {
            200: z.object({
              assignmentId: z.string().uuid(),
              patientId: z.string().uuid(),
              preferredChannel: z.enum([
                "IN_APP",
                "CALL",
                "WHATSAPP",
                "PORTAL_CHAT",
              ]),
              status: z.enum(["ACTIVE", "CLOSED"]),
              preferredLocale: z.string(),
              countryCode: z.string(),
              assignedAt: z.string(),
              patientFirstName: z.string().nullable(),
              qualification: z
                .object({
                  treatmentIntent: z.string(),
                  priorities: z.array(z.string()),
                  budgetEurMax: z.number().int().nullable(),
                  preferredTimeline: z.string().nullable(),
                  isUnsure: z.boolean(),
                })
                .nullable(),
              matches: z.array(
                z.object({
                  matchId: z.string().uuid(),
                  clinicId: z.string().uuid(),
                  clinicName: z.string(),
                  clinicSlug: z.string(),
                  clinicLogoUrl: z.string().nullable(),
                  clinicLogoSurfaceTone: z.enum(["LIGHT", "DARK"]),
                  state: z.string(),
                  suitabilityScore: z.number().int(),
                  updatedAt: z.string(),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PATIENT_GUIDE" },
          async (tx) => {
            const [row] = await tx
              .select({
                assignmentId: guideAssignments.id,
                patientId: guideAssignments.patientId,
                preferredChannel: guideAssignments.preferredChannel,
                status: guideAssignments.status,
                assignedAt: guideAssignments.assignedAt,
                profile: patientProfiles,
              })
              .from(guideAssignments)
              .innerJoin(
                patientProfiles,
                eq(guideAssignments.patientId, patientProfiles.id),
              )
              .where(eq(guideAssignments.id, request.params.assignmentId))
              .limit(1);

            if (!row) {
              throw new NotFoundError("Assigned patient dossier not found");
            }

            let patientFirstName: string | null = null;
            if (row.profile.deletedAt === null) {
              try {
                const phi = await deps.envelopeCrypto.decryptPhi(
                  tx,
                  row.patientId,
                  row.profile,
                );
                patientFirstName = phi.firstName;
              } catch {
                patientFirstName = null;
              }
            }

            const [latestQual] = await tx
              .select({
                step1TreatmentIntent:
                  qualificationSubmissions.step1TreatmentIntent,
                step2Priorities: qualificationSubmissions.step2Priorities,
                step3BudgetEurMax: qualificationSubmissions.step3BudgetEurMax,
                step3PreferredTimeline:
                  qualificationSubmissions.step3PreferredTimeline,
              })
              .from(qualificationSubmissions)
              .where(eq(qualificationSubmissions.patientId, row.patientId))
              .orderBy(desc(qualificationSubmissions.createdAt))
              .limit(1);

            const matchRows = await tx
              .select({
                matchId: matches.id,
                clinicId: matches.clinicId,
                clinicName: clinics.name,
                clinicSlug: clinics.slug,
                clinicLogoKey: clinics.logoObjectKey,
                clinicLogoSurfaceTone: clinics.logoSurfaceTone,
                state: matches.state,
                suitabilityScore: matches.suitabilityScore,
                updatedAt: matches.updatedAt,
              })
              .from(matches)
              .innerJoin(clinics, eq(matches.clinicId, clinics.id))
              .where(eq(matches.patientId, row.patientId))
              .orderBy(desc(matches.suitabilityScore));

            return {
              assignmentId: row.assignmentId,
              patientId: row.patientId,
              preferredChannel: row.preferredChannel,
              status: row.status,
              preferredLocale: row.profile.preferredLocale,
              countryCode: row.profile.countryCode,
              assignedAt: row.assignedAt.toISOString(),
              patientFirstName,
              qualification: latestQual
                ? {
                    treatmentIntent: latestQual.step1TreatmentIntent,
                    priorities: latestQual.step2Priorities,
                    budgetEurMax: latestQual.step3BudgetEurMax,
                    preferredTimeline: latestQual.step3PreferredTimeline,
                    isUnsure: latestQual.step1TreatmentIntent === "NOT_SURE_YET",
                  }
                : null,
              matches: matchRows.map((m) => ({
                matchId: m.matchId,
                clinicId: m.clinicId,
                clinicName: m.clinicName,
                clinicSlug: m.clinicSlug,
                clinicLogoUrl: resolvePublicMediaUrl(m.clinicLogoKey),
                clinicLogoSurfaceTone: m.clinicLogoSurfaceTone,
                state: m.state,
                suitabilityScore: m.suitabilityScore,
                updatedAt: m.updatedAt.toISOString(),
              })),
            };
          },
        );
      },
    );

    // PATCH /api/v1/guide/assignments/:assignmentId/status
    app.patch(
      "/assignments/:assignmentId/status",
      {
        preHandler: guideOnly,
        schema: {
          tags: ["Patient Guides"],
          summary: "Update status of an assigned patient dossier (ACTIVE | CLOSED)",
          params: z.object({ assignmentId: z.string().uuid() }),
          body: z.object({
            status: z.enum(["ACTIVE", "CLOSED"]),
          }),
          response: {
            200: z.object({
              assignmentId: z.string().uuid(),
              status: z.enum(["ACTIVE", "CLOSED"]),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PATIENT_GUIDE" },
          async (tx) => {
            const [updated] = await tx
              .update(guideAssignments)
              .set({ status: request.body.status })
              .where(and(eq(guideAssignments.id, request.params.assignmentId)))
              .returning();

            if (!updated) {
              throw new NotFoundError("Assigned patient dossier not found");
            }

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PATIENT_GUIDE",
              action: "GUIDE_ASSIGNMENT_STATUS_UPDATED",
              resourceType: "guide_assignment",
              resourceId: updated.id,
              metadata: { status: request.body.status },
            });

            return {
              assignmentId: updated.id,
              status: updated.status,
            };
          },
        );
      },
    );
  };
}
