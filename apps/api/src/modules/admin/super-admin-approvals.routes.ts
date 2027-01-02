import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { and, desc, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { withDbContext } from "../../db/client.js";
import { pendingAdminActions, users } from "../../db/schema.js";
import { getValkey } from "../../infra/valkey.js";
import { ConflictError } from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import { writeAuditLog } from "../audit/audit.service.js";
import { executeApprovedAdminAction } from "./maker-checker.service.js";

const ApprovalItemSchema = z.object({
  id: z.string().uuid(),
  requestedByAdminId: z.string().uuid(),
  requestedByEmail: z.string().nullable(),
  method: z.string(),
  routePath: z.string(),
  actionType: z.string(),
  targetResource: z.string(),
  targetId: z.string().nullable(),
  payloadJson: z.record(z.unknown()),
  payloadHash: z.string(),
  status: z.enum(["PENDING", "APPROVED", "REJECTED", "EXPIRED"]),
  reviewedBy: z.string().uuid().nullable(),
  reviewedAt: z.string().nullable(),
  rejectionReason: z.string().nullable(),
  expiresAt: z.string(),
  createdAt: z.string(),
});

export function createSuperAdminApprovalsRoutes(
  guards: ReturnType<typeof createAuthGuards>,
): FastifyPluginAsyncZod {
  return async (app) => {
    const superAdminRead = [
      guards.requireAuth,
      guards.requireMfaForPrivilegedRoles,
      guards.requireRoles(["SUPER_ADMIN"]),
    ];

    const superAdminWrite = [
      guards.requireAuth,
      guards.requireMfaForPrivilegedRoles,
      guards.requireRoles(["SUPER_ADMIN"]),
      guards.requireCsrfProtection,
    ];

    // GET /api/v1/super-admin/approvals
    app.get(
      "/approvals",
      {
        preHandler: superAdminRead,
        schema: {
          tags: ["Super Admin / Approvals"],
          summary: "List pending and historical admin actions awaiting Super Admin approval",
          querystring: z.object({
            status: z
              .enum(["PENDING", "APPROVED", "REJECTED", "EXPIRED", "ALL"])
              .default("ALL"),
            limit: z.coerce.number().int().min(1).max(200).default(100),
          }),
          response: {
            200: z.object({
              pendingCount: z.number().int(),
              items: z.array(ApprovalItemSchema),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const { status, limit } = request.query;

        return withDbContext(
          { userId: actor.userId, role: "SUPER_ADMIN" },
          async (tx) => {
            const rows = await tx
              .select({
                action: pendingAdminActions,
                requesterEmail: users.emailNormalized,
              })
              .from(pendingAdminActions)
              .leftJoin(
                users,
                eq(pendingAdminActions.requestedByAdminId, users.id),
              )
              .where(
                status === "ALL"
                  ? undefined
                  : eq(pendingAdminActions.status, status),
              )
              .orderBy(desc(pendingAdminActions.createdAt))
              .limit(limit);

            const now = Date.now();
            const items = rows.map(({ action, requesterEmail }) => {
              const effectiveStatus =
                action.status === "PENDING" && action.expiresAt.getTime() <= now
                  ? ("EXPIRED" as const)
                  : action.status;
              return {
                id: action.id,
                requestedByAdminId: action.requestedByAdminId,
                requestedByEmail: requesterEmail ?? null,
                method: action.method,
                routePath: action.routePath,
                actionType: action.actionType,
                targetResource: action.targetResource,
                targetId: action.targetId,
                payloadJson: action.payloadJson,
                payloadHash: action.payloadHash,
                status: effectiveStatus,
                reviewedBy: action.reviewedBy,
                reviewedAt: action.reviewedAt?.toISOString() ?? null,
                rejectionReason: action.rejectionReason,
                expiresAt: action.expiresAt.toISOString(),
                createdAt: action.createdAt.toISOString(),
              };
            });

            const pendingCount = items.filter((i) => i.status === "PENDING").length;
            return { pendingCount, items };
          },
        );
      },
    );

    // POST /api/v1/super-admin/approvals/:id/approve
    app.post(
      "/approvals/:id/approve",
      {
        preHandler: superAdminWrite,
        schema: {
          tags: ["Super Admin / Approvals"],
          summary: "Atomically approve and execute a pending admin action once",
          params: z.object({ id: z.string().uuid() }),
          response: {
            200: z.object({
              status: z.literal("APPROVED"),
              approvalId: z.string().uuid(),
              actionType: z.string(),
              result: z.record(z.unknown()),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const approvalId = request.params.id;
        const valkey = getValkey();

        const outcome = await withDbContext(
          { userId: actor.userId, role: "SUPER_ADMIN" },
          async (tx) => {
            // Atomic anti-replay lock: transitions PENDING -> APPROVED only once
            const lockedRows = await tx
              .update(pendingAdminActions)
              .set({
                status: "APPROVED",
                reviewedBy: actor.userId,
                reviewedAt: new Date(),
              })
              .where(
                and(
                  eq(pendingAdminActions.id, approvalId),
                  eq(pendingAdminActions.status, "PENDING"),
                  gt(pendingAdminActions.expiresAt, new Date()),
                ),
              )
              .returning();

            const locked = lockedRows[0];
            if (!locked) {
              throw new ConflictError(
                "Approval request is already processed, rejected, or expired",
                "APPROVAL_NOT_PENDING",
              );
            }

            const exec = await executeApprovedAdminAction(tx, actor, locked);

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "SUPER_ADMIN",
              action: "ADMIN_ACTION_APPROVED",
              resourceType: locked.targetResource,
              resourceId: locked.targetId,
              metadata: {
                approvalId: locked.id,
                requestedByAdminId: locked.requestedByAdminId,
                actionType: locked.actionType,
                payloadHash: locked.payloadHash,
              },
            });

            return {
              actionType: locked.actionType,
              result: exec.result,
              revokedSessionIds: exec.revokedSessionIds,
            };
          },
        );

        for (const sid of outcome.revokedSessionIds) {
          await valkey.set(`session:revoked:${sid}`, "1", "EX", 900);
        }

        return {
          status: "APPROVED" as const,
          approvalId,
          actionType: outcome.actionType,
          result: outcome.result,
        };
      },
    );

    // POST /api/v1/super-admin/approvals/:id/reject
    app.post(
      "/approvals/:id/reject",
      {
        preHandler: superAdminWrite,
        schema: {
          tags: ["Super Admin / Approvals"],
          summary: "Reject a pending admin action with an optional reason",
          params: z.object({ id: z.string().uuid() }),
          body: z
            .object({
              reason: z.string().trim().max(500).optional(),
            })
            .nullish(),
          response: {
            200: z.object({
              status: z.literal("REJECTED"),
              approvalId: z.string().uuid(),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const approvalId = request.params.id;
        const body = (request.body ?? {}) as { reason?: string };

        await withDbContext(
          { userId: actor.userId, role: "SUPER_ADMIN" },
          async (tx) => {
            const lockedRows = await tx
              .update(pendingAdminActions)
              .set({
                status: "REJECTED",
                reviewedBy: actor.userId,
                reviewedAt: new Date(),
                rejectionReason: body.reason ?? null,
              })
              .where(
                and(
                  eq(pendingAdminActions.id, approvalId),
                  eq(pendingAdminActions.status, "PENDING"),
                ),
              )
              .returning();

            const locked = lockedRows[0];
            if (!locked) {
              throw new ConflictError(
                "Approval request is no longer pending",
                "APPROVAL_NOT_PENDING",
              );
            }

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "SUPER_ADMIN",
              action: "ADMIN_ACTION_REJECTED",
              resourceType: locked.targetResource,
              resourceId: locked.targetId,
              metadata: {
                approvalId: locked.id,
                requestedByAdminId: locked.requestedByAdminId,
                actionType: locked.actionType,
                reason: body.reason ?? null,
              },
            });
          },
        );

        return {
          status: "REJECTED" as const,
          approvalId,
        };
      },
    );
  };
}
