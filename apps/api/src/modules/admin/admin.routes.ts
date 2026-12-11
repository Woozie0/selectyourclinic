import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { and, count, desc, eq, gte, lte, type SQL } from "drizzle-orm";
import { z } from "zod";
import { withDbContext } from "../../db/client.js";
import {
  auditLogs,
  b2bPlans,
  clinics,
  clinicSubscriptions,
  creditLedger,
  matches,
} from "../../db/schema.js";
import { NotFoundError } from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import { resolvePublicMediaUrl } from "../../storage/public-media-url.js";
import { writeAuditLog } from "../audit/audit.service.js";

export function createAdminRoutes(
  guards: ReturnType<typeof createAuthGuards>,
): FastifyPluginAsyncZod {
  return async (app) => {
    const adminOnly = [
      guards.requireAuth,
      guards.requireMfaForPrivilegedRoles,
      guards.requireRoles(["PLATFORM_ADMIN"]),
    ];

    // GET /api/v1/admin/clinics (all statuses, 0 patient PHI)
    app.get(
      "/clinics",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary:
            "List all clinics with verification status, B2B tier, match count, and credit balance (zero PHI)",
          response: {
            200: z.object({
              items: z.array(
                z.object({
                  id: z.string().uuid(),
                  slug: z.string(),
                  name: z.string(),
                  legalName: z.string(),
                  countryCode: z.string(),
                  city: z.string(),
                  district: z.string(),
                  verificationStatus: z.enum(["PENDING", "VERIFIED", "SUSPENDED"]),
                  logoUrl: z.string().nullable(),
                  logoSurfaceTone: z.enum(["LIGHT", "DARK"]),
                  activePlanTier: z
                    .enum(["VERIFIED", "GROWTH", "PRIORITY"])
                    .nullable(),
                  matchesCount: z.number().int(),
                  creditBalance: z.number().int(),
                  updatedAt: z.string(),
                }),
              ),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const items = await withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const clinicRows = await tx
              .select()
              .from(clinics)
              .orderBy(clinics.name);

            const matchCounts = await tx
              .select({
                clinicId: matches.clinicId,
                cnt: count(),
              })
              .from(matches)
              .groupBy(matches.clinicId);
            const matchMap = new Map(
              matchCounts.map((m) => [m.clinicId, Number(m.cnt)]),
            );

            const subRows = await tx
              .select({
                clinicId: clinicSubscriptions.clinicId,
                tier: b2bPlans.tier,
                createdAt: clinicSubscriptions.createdAt,
              })
              .from(clinicSubscriptions)
              .innerJoin(b2bPlans, eq(clinicSubscriptions.planId, b2bPlans.id))
              .orderBy(desc(clinicSubscriptions.createdAt));

            const planMap = new Map<
              string,
              "VERIFIED" | "GROWTH" | "PRIORITY"
            >();
            for (const s of subRows) {
              if (!planMap.has(s.clinicId)) {
                planMap.set(s.clinicId, s.tier);
              }
            }

            const ledgerRows = await tx
              .select({
                clinicId: creditLedger.clinicId,
                balanceAfter: creditLedger.balanceAfter,
              })
              .from(creditLedger)
              .orderBy(desc(creditLedger.createdAt), desc(creditLedger.id));

            const creditMap = new Map<string, number>();
            for (const l of ledgerRows) {
              if (!creditMap.has(l.clinicId)) {
                creditMap.set(l.clinicId, l.balanceAfter);
              }
            }

            return clinicRows.map((c) => ({
              id: c.id,
              slug: c.slug,
              name: c.name,
              legalName: c.legalName,
              countryCode: c.countryCode,
              city: c.city,
              district: c.district,
              verificationStatus: c.verificationStatus,
              logoUrl: resolvePublicMediaUrl(c.logoObjectKey),
              logoSurfaceTone: c.logoSurfaceTone,
              activePlanTier: planMap.get(c.id) ?? null,
              matchesCount: matchMap.get(c.id) ?? 0,
              creditBalance: creditMap.get(c.id) ?? 0,
              updatedAt: c.updatedAt.toISOString(),
            }));
          },
        );

        return { items };
      },
    );

    // PATCH /api/v1/admin/clinics/:clinicId/verification
    app.patch(
      "/clinics/:clinicId/verification",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary: "Approve or suspend clinic verification status",
          params: z.object({ clinicId: z.string().uuid() }),
          body: z.object({
            verificationStatus: z.enum(["PENDING", "VERIFIED", "SUSPENDED"]),
            reason: z.string().min(3).max(500).optional(),
          }),
          response: {
            200: z.object({
              id: z.string().uuid(),
              verificationStatus: z.enum(["PENDING", "VERIFIED", "SUSPENDED"]),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const [updated] = await tx
              .update(clinics)
              .set({
                verificationStatus: request.body.verificationStatus,
                updatedAt: new Date(),
              })
              .where(eq(clinics.id, request.params.clinicId))
              .returning();

            if (!updated) {
              throw new NotFoundError("Clinic not found");
            }

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PLATFORM_ADMIN",
              action: "CLINIC_VERIFICATION_UPDATED",
              resourceType: "clinic",
              resourceId: updated.id,
              clinicId: updated.id,
              metadata: {
                verificationStatus: request.body.verificationStatus,
                reason: request.body.reason ?? null,
              },
            });

            return {
              id: updated.id,
              verificationStatus: updated.verificationStatus,
            };
          },
        );
      },
    );

    // GET /api/v1/admin/audit-logs (read-only paginated supervision, zero PHI)
    app.get(
      "/audit-logs",
      {
        preHandler: adminOnly,
        schema: {
          tags: ["Admin"],
          summary:
            "Paginated read-only security audit log explorer with action, role, and date filters",
          querystring: z.object({
            action: z.string().min(1).max(120).optional(),
            actorRole: z.string().min(1).max(60).optional(),
            from: z.string().datetime().optional(),
            to: z.string().datetime().optional(),
            limit: z.coerce.number().int().min(1).max(100).default(30),
            offset: z.coerce.number().int().min(0).default(0),
          }),
          response: {
            200: z.object({
              items: z.array(
                z.object({
                  id: z.string().uuid(),
                  actorUserId: z.string().uuid().nullable(),
                  actorRole: z.string().nullable(),
                  action: z.string(),
                  resourceType: z.string(),
                  resourceId: z.string().uuid().nullable(),
                  clinicId: z.string().uuid().nullable(),
                  metadata: z.record(z.unknown()),
                  createdAt: z.string(),
                }),
              ),
              total: z.number().int(),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const q = request.query;

        return withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) => {
            const filters: SQL[] = [];
            if (q.action) filters.push(eq(auditLogs.action, q.action.trim()));
            if (q.actorRole) {
              filters.push(eq(auditLogs.actorRole, q.actorRole.trim()));
            }
            if (q.from) filters.push(gte(auditLogs.createdAt, new Date(q.from)));
            if (q.to) filters.push(lte(auditLogs.createdAt, new Date(q.to)));

            const whereClause = filters.length > 0 ? and(...filters) : undefined;

            const [totalRow] = await tx
              .select({ cnt: count() })
              .from(auditLogs)
              .where(whereClause);

            const rows = await tx
              .select({
                id: auditLogs.id,
                actorUserId: auditLogs.actorUserId,
                actorRole: auditLogs.actorRole,
                action: auditLogs.action,
                resourceType: auditLogs.resourceType,
                resourceId: auditLogs.resourceId,
                clinicId: auditLogs.clinicId,
                metadata: auditLogs.metadata,
                createdAt: auditLogs.createdAt,
              })
              .from(auditLogs)
              .where(whereClause)
              .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
              .limit(q.limit)
              .offset(q.offset);

            return {
              items: rows.map((r) => ({
                ...r,
                createdAt: r.createdAt.toISOString(),
              })),
              total: Number(totalRow?.cnt ?? 0),
            };
          },
        );
      },
    );
  };
}
