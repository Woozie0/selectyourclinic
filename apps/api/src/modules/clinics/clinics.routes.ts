import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { FastifyRequest } from "fastify";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { PRICING_UNLOCKED_MATCH_STATES } from "@syc/shared-types";
import {
  withDbContext,
  withPublicCatalogDbContext,
} from "../../db/client.js";
import {
  clinicAccreditations,
  clinicKnowledgeEntries,
  clinicMembers,
  clinics,
  clinicTreatments,
  matches,
  treatments,
  users,
  userTotpSecrets,
} from "../../db/schema.js";
import { getValkey } from "../../infra/valkey.js";
import type { EdDsaJwtService } from "../../security/auth/jwt.js";
import { NotFoundError } from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import { resolvePublicMediaUrl } from "../../storage/public-media-url.js";
import { writeAuditLog } from "../audit/audit.service.js";

const PublicTreatmentOfferingSchema = z.object({
  treatmentId: z.string().uuid(),
  treatmentSlug: z.string(),
  treatmentName: z.string(),
  category: z.string(),
  pricingLocked: z.boolean(),
  priceMinEur: z.number().int().optional(),
  priceMaxEur: z.number().int().optional(),
  stayDaysMin: z.number().int(),
  stayDaysMax: z.number().int(),
  visitsCount: z.number().int(),
  remoteAftercareIncluded: z.boolean(),
  priceConfirmedByClinicDisclaimer: z.string(),
});

const ClinicPortalTreatmentOfferingSchema = z.object({
  id: z.string().uuid(),
  treatmentId: z.string().uuid(),
  treatmentSlug: z.string(),
  treatmentName: z.string(),
  category: z.string(),
  priceMinEur: z.number().int(),
  priceMaxEur: z.number().int(),
  stayDaysMin: z.number().int(),
  stayDaysMax: z.number().int(),
  visitsCount: z.number().int(),
  remoteAftercareIncluded: z.boolean(),
  priceConfirmedByClinicDisclaimer: z.string(),
  isActive: z.boolean(),
});

const PublicClinicSummarySchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
  countryCode: z.string(),
  city: z.string(),
  district: z.string(),
  languagesSpoken: z.array(z.string()),
  aftercarePolicy: z.string(),
  logoUrl: z.string().nullable(),
  logoSurfaceTone: z.enum(["LIGHT", "DARK"]),
  pricingLocked: z.boolean(),
  treatments: z.array(PublicTreatmentOfferingSchema),
});

const ClinicPortalProfileSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
  legalName: z.string(),
  countryCode: z.string(),
  city: z.string(),
  district: z.string(),
  verificationStatus: z.enum(["PENDING", "VERIFIED", "SUSPENDED"]),
  languagesSpoken: z.array(z.string()),
  aftercarePolicy: z.string(),
  logoUrl: z.string().nullable(),
  logoSurfaceTone: z.enum(["LIGHT", "DARK"]),
});

const ClinicKnowledgeEntrySchema = z.object({
  id: z.string().uuid(),
  entryType: z.enum(["SPECIALTY", "HIGHLIGHT", "PRACTITIONER", "FAQ"]),
  title: z.string(),
  body: z.string(),
  tags: z.array(z.string()),
  anxietyFriendly: z.boolean(),
  sedationAvailable: z.boolean(),
  inHouseLab: z.boolean(),
  vipTransfer: z.boolean(),
  updatedAt: z.string(),
});

async function resolveUnlockedClinicIdsForRequest(
  request: FastifyRequest,
  jwtService?: EdDsaJwtService,
): Promise<Set<string>> {
  if (!jwtService) return new Set();
  const auth = request.headers.authorization;
  if (!auth || !auth.startsWith("Bearer ")) return new Set();
  const token = auth.slice("Bearer ".length).trim();
  if (!token) return new Set();

  try {
    const claims = await jwtService.verifyAccessToken(token);
    if (claims.role !== "PATIENT") return new Set();
    const isRevoked = await getValkey().get(`session:revoked:${claims.sid}`);
    if (isRevoked !== null) return new Set();

    return await withDbContext(
      { userId: claims.sub, role: "PATIENT" },
      async (tx) => {
        const rows = await tx
          .select({ clinicId: matches.clinicId })
          .from(matches)
          .where(inArray(matches.state, [...PRICING_UNLOCKED_MATCH_STATES]));
        return new Set(rows.map((r) => r.clinicId));
      },
    );
  } catch {
    return new Set();
  }
}

export function createPublicClinicsRoutes(
  jwtService?: EdDsaJwtService,
): FastifyPluginAsyncZod {
  return async (app) => {
    // GET /api/v1/clinics (VERIFIED clinics only, prices locked unless officially matched)
    app.get(
      "/",
      {
        schema: {
          tags: ["Clinics (Public)"],
          summary:
            "List verified clinics (pricing locked before official patient match)",
          response: {
            200: z.object({ items: z.array(PublicClinicSummarySchema) }),
          },
        },
      },
      async (request) => {
        const unlockedClinicIds = await resolveUnlockedClinicIdsForRequest(
          request,
          jwtService,
        );
        const items = await withPublicCatalogDbContext(async (tx) => {
          const verifiedClinics = await tx.select().from(clinics);
          const offerings = await tx
            .select({
              clinicId: clinicTreatments.clinicId,
              treatmentId: treatments.id,
              treatmentSlug: treatments.slug,
              treatmentName: treatments.nameEn,
              category: treatments.category,
              priceMinEur: clinicTreatments.priceMinEur,
              priceMaxEur: clinicTreatments.priceMaxEur,
              stayDaysMin: clinicTreatments.stayDaysMin,
              stayDaysMax: clinicTreatments.stayDaysMax,
              visitsCount: clinicTreatments.visitsCount,
              remoteAftercareIncluded: clinicTreatments.remoteAftercareIncluded,
              priceConfirmedByClinicDisclaimer:
                clinicTreatments.priceConfirmedByClinicDisclaimer,
            })
            .from(clinicTreatments)
            .innerJoin(
              treatments,
              eq(clinicTreatments.treatmentId, treatments.id),
            );

          const sortedClinics = [...verifiedClinics].sort((a, b) => {
            const aLogo = a.logoObjectKey ? 0 : 1;
            const bLogo = b.logoObjectKey ? 0 : 1;
            if (aLogo !== bLogo) return aLogo - bLogo;
            return a.name.localeCompare(b.name);
          });

          return sortedClinics.map((c) => {
            const pricingLocked = !unlockedClinicIds.has(c.id);
            return {
              id: c.id,
              slug: c.slug,
              name: c.name,
              countryCode: c.countryCode,
              city: c.city,
              district: c.district,
              languagesSpoken: c.languagesSpoken,
              aftercarePolicy: c.aftercarePolicy,
              logoUrl: resolvePublicMediaUrl(c.logoObjectKey),
              logoSurfaceTone: c.logoSurfaceTone,
              pricingLocked,
              treatments: offerings
                .filter((o) => o.clinicId === c.id)
                .map(({ clinicId: _cid, priceMinEur, priceMaxEur, ...rest }) =>
                  pricingLocked
                    ? { ...rest, pricingLocked: true }
                    : {
                        ...rest,
                        pricingLocked: false,
                        priceMinEur,
                        priceMaxEur,
                      },
                ),
            };
          });
        });

        return { items };
      },
    );

    // GET /api/v1/clinics/:slug
    app.get(
      "/:slug",
      {
        schema: {
          tags: ["Clinics (Public)"],
          summary:
            "Get verified clinic detail by slug (pricing locked before match)",
          params: z.object({ slug: z.string().min(1).max(120) }),
          response: {
            200: PublicClinicSummarySchema.extend({
              accreditations: z.array(
                z.object({
                  authority: z.string(),
                  validUntil: z.string(),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const unlockedClinicIds = await resolveUnlockedClinicIdsForRequest(
          request,
          jwtService,
        );
        return withPublicCatalogDbContext(async (tx) => {
          const [clinic] = await tx
            .select()
            .from(clinics)
            .where(eq(clinics.slug, request.params.slug))
            .limit(1);

          if (!clinic) {
            throw new NotFoundError("Verified clinic not found");
          }

          const pricingLocked = !unlockedClinicIds.has(clinic.id);

          const offerings = await tx
            .select({
              treatmentId: treatments.id,
              treatmentSlug: treatments.slug,
              treatmentName: treatments.nameEn,
              category: treatments.category,
              priceMinEur: clinicTreatments.priceMinEur,
              priceMaxEur: clinicTreatments.priceMaxEur,
              stayDaysMin: clinicTreatments.stayDaysMin,
              stayDaysMax: clinicTreatments.stayDaysMax,
              visitsCount: clinicTreatments.visitsCount,
              remoteAftercareIncluded: clinicTreatments.remoteAftercareIncluded,
              priceConfirmedByClinicDisclaimer:
                clinicTreatments.priceConfirmedByClinicDisclaimer,
            })
            .from(clinicTreatments)
            .innerJoin(
              treatments,
              eq(clinicTreatments.treatmentId, treatments.id),
            )
            .where(eq(clinicTreatments.clinicId, clinic.id));

          const accrs = await tx
            .select({
              authority: clinicAccreditations.authority,
              validUntil: clinicAccreditations.validUntil,
            })
            .from(clinicAccreditations)
            .where(eq(clinicAccreditations.clinicId, clinic.id));

          return {
            id: clinic.id,
            slug: clinic.slug,
            name: clinic.name,
            countryCode: clinic.countryCode,
            city: clinic.city,
            district: clinic.district,
            languagesSpoken: clinic.languagesSpoken,
            aftercarePolicy: clinic.aftercarePolicy,
            logoUrl: resolvePublicMediaUrl(clinic.logoObjectKey),
            logoSurfaceTone: clinic.logoSurfaceTone,
            pricingLocked,
            treatments: offerings.map(
              ({ priceMinEur, priceMaxEur, ...rest }) =>
                pricingLocked
                  ? { ...rest, pricingLocked: true }
                  : {
                      ...rest,
                      pricingLocked: false,
                      priceMinEur,
                      priceMaxEur,
                    },
            ),
            accreditations: accrs.map((a) => ({
              authority: a.authority,
              validUntil: a.validUntil.toISOString(),
            })),
          };
        });
      },
    );
  };
}

export function createClinicPortalRoutes(
  guards: ReturnType<typeof createAuthGuards>,
): FastifyPluginAsyncZod {
  return async (app) => {
    const clinicReadGuards = [
      guards.requireAuth,
      guards.requireMfaForPrivilegedRoles,
      guards.requireRoles(["CLINIC_ADMIN", "CLINIC_STAFF"]),
    ];

    const clinicAdminGuards = [
      guards.requireAuth,
      guards.requireMfaForPrivilegedRoles,
      guards.requireRoles(["CLINIC_ADMIN"]),
    ];

    // GET /api/v1/clinic-portal/profile
    app.get(
      "/profile",
      {
        preHandler: clinicReadGuards,
        schema: {
          tags: ["Clinic Portal (B2B)"],
          summary: "Get own clinic profile (RLS tenant-isolated)",
          response: { 200: ClinicPortalProfileSchema },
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
            const [clinic] = await tx
              .select()
              .from(clinics)
              .where(eq(clinics.id, actor.clinicId!))
              .limit(1);

            if (!clinic) {
              throw new NotFoundError("Clinic not found");
            }

            return {
              id: clinic.id,
              slug: clinic.slug,
              name: clinic.name,
              legalName: clinic.legalName,
              countryCode: clinic.countryCode,
              city: clinic.city,
              district: clinic.district,
              verificationStatus: clinic.verificationStatus,
              languagesSpoken: clinic.languagesSpoken,
              aftercarePolicy: clinic.aftercarePolicy,
              logoUrl: resolvePublicMediaUrl(clinic.logoObjectKey),
              logoSurfaceTone: clinic.logoSurfaceTone,
            };
          },
        );
      },
    );

    // PATCH /api/v1/clinic-portal/profile (CLINIC_ADMIN + MFA only)
    app.patch(
      "/profile",
      {
        preHandler: clinicAdminGuards,
        schema: {
          tags: ["Clinic Portal (B2B)"],
          summary: "Update own clinic profile (CLINIC_ADMIN + MFA only)",
          body: z.object({
            aftercarePolicy: z.string().min(5).max(1000).optional(),
            languagesSpoken: z.array(z.string().min(2).max(5)).min(1).optional(),
            district: z.string().min(2).max(120).optional(),
          }),
          response: { 200: ClinicPortalProfileSchema },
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
            const [updated] = await tx
              .update(clinics)
              .set({
                ...(request.body.aftercarePolicy !== undefined
                  ? { aftercarePolicy: request.body.aftercarePolicy }
                  : {}),
                ...(request.body.languagesSpoken !== undefined
                  ? { languagesSpoken: request.body.languagesSpoken }
                  : {}),
                ...(request.body.district !== undefined
                  ? { district: request.body.district }
                  : {}),
                updatedAt: new Date(),
              })
              .where(eq(clinics.id, actor.clinicId!))
              .returning();

            if (!updated) {
              throw new NotFoundError("Clinic not found");
            }

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: actor.role,
              action: "CLINIC_PROFILE_UPDATED",
              resourceType: "clinic",
              resourceId: updated.id,
              clinicId: updated.id,
            });

            return {
              id: updated.id,
              slug: updated.slug,
              name: updated.name,
              legalName: updated.legalName,
              countryCode: updated.countryCode,
              city: updated.city,
              district: updated.district,
              verificationStatus: updated.verificationStatus,
              languagesSpoken: updated.languagesSpoken,
              aftercarePolicy: updated.aftercarePolicy,
              logoUrl: resolvePublicMediaUrl(updated.logoObjectKey),
              logoSurfaceTone: updated.logoSurfaceTone,
            };
          },
        );
      },
    );

    // GET /api/v1/clinic-portal/treatments
    app.get(
      "/treatments",
      {
        preHandler: clinicReadGuards,
        schema: {
          tags: ["Clinic Portal (B2B)"],
          summary: "List own clinic treatment pricing & stay details",
          response: {
            200: z.object({
              items: z.array(ClinicPortalTreatmentOfferingSchema),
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
            return tx
              .select({
                id: clinicTreatments.id,
                treatmentId: treatments.id,
                treatmentSlug: treatments.slug,
                treatmentName: treatments.nameEn,
                category: treatments.category,
                priceMinEur: clinicTreatments.priceMinEur,
                priceMaxEur: clinicTreatments.priceMaxEur,
                stayDaysMin: clinicTreatments.stayDaysMin,
                stayDaysMax: clinicTreatments.stayDaysMax,
                visitsCount: clinicTreatments.visitsCount,
                remoteAftercareIncluded:
                  clinicTreatments.remoteAftercareIncluded,
                priceConfirmedByClinicDisclaimer:
                  clinicTreatments.priceConfirmedByClinicDisclaimer,
                isActive: clinicTreatments.isActive,
              })
              .from(clinicTreatments)
              .innerJoin(
                treatments,
                eq(clinicTreatments.treatmentId, treatments.id),
              )
              .where(eq(clinicTreatments.clinicId, actor.clinicId!));
          },
        );

        return { items };
      },
    );

    // PUT /api/v1/clinic-portal/treatments/:treatmentId (CLINIC_ADMIN + MFA only)
    app.put(
      "/treatments/:treatmentId",
      {
        preHandler: clinicAdminGuards,
        schema: {
          tags: ["Clinic Portal (B2B)"],
          summary: "Upsert own clinic indicative treatment offering",
          params: z.object({ treatmentId: z.string().uuid() }),
          body: z
            .object({
              priceMinEur: z.number().int().min(0),
              priceMaxEur: z.number().int().min(0),
              stayDaysMin: z.number().int().min(1),
              stayDaysMax: z.number().int().min(1),
              visitsCount: z.number().int().min(1),
              remoteAftercareIncluded: z.boolean(),
              isActive: z.boolean().default(true),
            })
            .refine((d) => d.priceMaxEur >= d.priceMinEur, {
              message: "priceMaxEur must be >= priceMinEur",
            })
            .refine((d) => d.stayDaysMax >= d.stayDaysMin, {
              message: "stayDaysMax must be >= stayDaysMin",
            }),
          response: {
            200: z.object({
              id: z.string().uuid(),
              clinicId: z.string().uuid(),
              treatmentId: z.string().uuid(),
              priceMinEur: z.number().int(),
              priceMaxEur: z.number().int(),
              stayDaysMin: z.number().int(),
              stayDaysMax: z.number().int(),
              visitsCount: z.number().int(),
              remoteAftercareIncluded: z.boolean(),
              isActive: z.boolean(),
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
            const [txRow] = await tx
              .select({ id: treatments.id })
              .from(treatments)
              .where(eq(treatments.id, request.params.treatmentId))
              .limit(1);

            if (!txRow) {
              throw new NotFoundError("Treatment not found");
            }

            const [existing] = await tx
              .select()
              .from(clinicTreatments)
              .where(
                and(
                  eq(clinicTreatments.clinicId, actor.clinicId!),
                  eq(
                    clinicTreatments.treatmentId,
                    request.params.treatmentId,
                  ),
                ),
              )
              .limit(1);

            let saved;
            if (existing) {
              const [updated] = await tx
                .update(clinicTreatments)
                .set({
                  priceMinEur: request.body.priceMinEur,
                  priceMaxEur: request.body.priceMaxEur,
                  stayDaysMin: request.body.stayDaysMin,
                  stayDaysMax: request.body.stayDaysMax,
                  visitsCount: request.body.visitsCount,
                  remoteAftercareIncluded:
                    request.body.remoteAftercareIncluded,
                  isActive: request.body.isActive,
                })
                .where(eq(clinicTreatments.id, existing.id))
                .returning();
              saved = updated!;
            } else {
              const [inserted] = await tx
                .insert(clinicTreatments)
                .values({
                  clinicId: actor.clinicId!,
                  treatmentId: request.params.treatmentId,
                  priceMinEur: request.body.priceMinEur,
                  priceMaxEur: request.body.priceMaxEur,
                  stayDaysMin: request.body.stayDaysMin,
                  stayDaysMax: request.body.stayDaysMax,
                  visitsCount: request.body.visitsCount,
                  remoteAftercareIncluded:
                    request.body.remoteAftercareIncluded,
                  isActive: request.body.isActive,
                })
                .returning();
              saved = inserted!;
            }

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: actor.role,
              action: "CLINIC_TREATMENT_UPDATED",
              resourceType: "clinic_treatment",
              resourceId: saved.id,
              clinicId: actor.clinicId!,
            });

            return {
              id: saved.id,
              clinicId: saved.clinicId,
              treatmentId: saved.treatmentId,
              priceMinEur: saved.priceMinEur,
              priceMaxEur: saved.priceMaxEur,
              stayDaysMin: saved.stayDaysMin,
              stayDaysMax: saved.stayDaysMax,
              visitsCount: saved.visitsCount,
              remoteAftercareIncluded: saved.remoteAftercareIncluded,
              isActive: saved.isActive,
            };
          },
        );
      },
    );

    // GET /api/v1/clinic-portal/treatments-catalog
    app.get(
      "/treatments-catalog",
      {
        preHandler: clinicReadGuards,
        schema: {
          tags: ["Clinic Portal (B2B)"],
          summary: "List canonical treatments available to attach offerings",
          response: {
            200: z.object({
              items: z.array(
                z.object({
                  id: z.string().uuid(),
                  slug: z.string(),
                  nameEn: z.string(),
                  category: z.string(),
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
          async (tx) =>
            tx
              .select({
                id: treatments.id,
                slug: treatments.slug,
                nameEn: treatments.nameEn,
                category: treatments.category,
              })
              .from(treatments),
        );
        return { items };
      },
    );

    // GET /api/v1/clinic-portal/knowledge
    app.get(
      "/knowledge",
      {
        preHandler: clinicReadGuards,
        schema: {
          tags: ["Clinic Portal (B2B)"],
          summary: "List own clinic knowledge entries feeding patient concierge",
          response: {
            200: z.object({
              items: z.array(ClinicKnowledgeEntrySchema),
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
            const rows = await tx
              .select()
              .from(clinicKnowledgeEntries)
              .where(eq(clinicKnowledgeEntries.clinicId, actor.clinicId!))
              .orderBy(desc(clinicKnowledgeEntries.updatedAt));
            return rows.map((r) => ({
              id: r.id,
              entryType: r.entryType,
              title: r.title,
              body: r.body,
              tags: r.tags,
              anxietyFriendly: r.anxietyFriendly,
              sedationAvailable: r.sedationAvailable,
              inHouseLab: r.inHouseLab,
              vipTransfer: r.vipTransfer,
              updatedAt: r.updatedAt.toISOString(),
            }));
          },
        );
        return { items };
      },
    );

    // POST /api/v1/clinic-portal/knowledge (CLINIC_ADMIN + MFA only)
    app.post(
      "/knowledge",
      {
        preHandler: clinicAdminGuards,
        schema: {
          tags: ["Clinic Portal (B2B)"],
          summary:
            "Add an FAQ, practitioner highlight, or anxiety protocol (updates tsvector automatically)",
          body: z.object({
            entryType: z.enum(["SPECIALTY", "HIGHLIGHT", "PRACTITIONER", "FAQ"]),
            title: z.string().min(4).max(160),
            body: z.string().min(10).max(2000),
            tags: z.array(z.string().min(1).max(40)).max(15).default([]),
            anxietyFriendly: z.boolean().default(false),
            sedationAvailable: z.boolean().default(false),
            inHouseLab: z.boolean().default(false),
            vipTransfer: z.boolean().default(false),
          }),
          response: {
            201: ClinicKnowledgeEntrySchema,
          },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const created = await withDbContext(
          {
            userId: actor.userId,
            role: actor.role,
            clinicId: actor.clinicId,
          },
          async (tx) => {
            const [clinic] = await tx
              .select({
                name: clinics.name,
                city: clinics.city,
                district: clinics.district,
                languagesSpoken: clinics.languagesSpoken,
              })
              .from(clinics)
              .where(eq(clinics.id, actor.clinicId!))
              .limit(1);

            if (!clinic) {
              throw new NotFoundError("Clinic not found");
            }

            const searchText = [
              clinic.name,
              clinic.district,
              clinic.city,
              clinic.languagesSpoken.join(" "),
              request.body.tags.join(" "),
              request.body.anxietyFriendly ? "anxiety gentle calm peur" : "",
              request.body.sedationAvailable ? "sedation conscious twilight" : "",
              request.body.inHouseLab ? "in house lab cad cam same day" : "",
              request.body.vipTransfer ? "vip transfer airport hotel" : "",
            ]
              .filter(Boolean)
              .join(" ");

            const [inserted] = await tx
              .insert(clinicKnowledgeEntries)
              .values({
                clinicId: actor.clinicId!,
                entryType: request.body.entryType,
                title: request.body.title.trim(),
                body: request.body.body.trim(),
                tags: request.body.tags.map((t) => t.trim().toLowerCase()),
                anxietyFriendly: request.body.anxietyFriendly,
                sedationAvailable: request.body.sedationAvailable,
                inHouseLab: request.body.inHouseLab,
                vipTransfer: request.body.vipTransfer,
                searchText,
              })
              .returning();

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: actor.role,
              action: "CLINIC_KNOWLEDGE_CREATED",
              resourceType: "clinic_knowledge_entry",
              resourceId: inserted!.id,
              clinicId: actor.clinicId!,
            });

            return inserted!;
          },
        );

        return reply.code(201).send({
          id: created.id,
          entryType: created.entryType,
          title: created.title,
          body: created.body,
          tags: created.tags,
          anxietyFriendly: created.anxietyFriendly,
          sedationAvailable: created.sedationAvailable,
          inHouseLab: created.inHouseLab,
          vipTransfer: created.vipTransfer,
          updatedAt: created.updatedAt.toISOString(),
        });
      },
    );

    // DELETE /api/v1/clinic-portal/knowledge/:entryId (CLINIC_ADMIN + MFA only)
    app.delete(
      "/knowledge/:entryId",
      {
        preHandler: clinicAdminGuards,
        schema: {
          tags: ["Clinic Portal (B2B)"],
          summary: "Delete own clinic knowledge entry (RLS tenant-isolated)",
          params: z.object({ entryId: z.string().uuid() }),
          response: {
            200: z.object({ deleted: z.literal(true), id: z.string().uuid() }),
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
            const [deleted] = await tx
              .delete(clinicKnowledgeEntries)
              .where(
                and(
                  eq(clinicKnowledgeEntries.id, request.params.entryId),
                  eq(clinicKnowledgeEntries.clinicId, actor.clinicId!),
                ),
              )
              .returning({ id: clinicKnowledgeEntries.id });

            if (!deleted) {
              throw new NotFoundError("Knowledge entry not found for clinic");
            }

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: actor.role,
              action: "CLINIC_KNOWLEDGE_DELETED",
              resourceType: "clinic_knowledge_entry",
              resourceId: deleted.id,
              clinicId: actor.clinicId!,
            });

            return { deleted: true as const, id: deleted.id };
          },
        );
      },
    );

    // GET /api/v1/clinic-portal/team (CLINIC_ADMIN + MFA only, RLS-scoped to clinicMembers)
    app.get(
      "/team",
      {
        preHandler: clinicAdminGuards,
        schema: {
          tags: ["Clinic Portal (B2B)"],
          summary: "List team members belonging strictly to own clinic",
          response: {
            200: z.object({
              items: z.array(
                z.object({
                  userId: z.string().uuid(),
                  email: z.string(),
                  memberRole: z.enum(["CLINIC_ADMIN", "CLINIC_STAFF"]),
                  isActive: z.boolean(),
                  mfaEnrolled: z.boolean(),
                  joinedAt: z.string(),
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
            const memberRows = await tx
              .select({
                userId: clinicMembers.userId,
                memberRole: clinicMembers.memberRole,
                joinedAt: clinicMembers.createdAt,
                emailNormalized: users.emailNormalized,
                isActive: users.isActive,
                mfaEnabled: userTotpSecrets.isEnabled,
                mfaVerified: userTotpSecrets.isVerified,
              })
              .from(clinicMembers)
              .innerJoin(users, eq(clinicMembers.userId, users.id))
              .leftJoin(
                userTotpSecrets,
                eq(userTotpSecrets.userId, clinicMembers.userId),
              )
              .where(eq(clinicMembers.clinicId, actor.clinicId!));

            return memberRows.map((m) => ({
              userId: m.userId,
              email: m.emailNormalized ?? "",
              memberRole: m.memberRole as "CLINIC_ADMIN" | "CLINIC_STAFF",
              isActive: m.isActive,
              mfaEnrolled: Boolean(m.mfaEnabled && m.mfaVerified),
              joinedAt: m.joinedAt.toISOString(),
            }));
          },
        );
        return { items };
      },
    );
  };
}
