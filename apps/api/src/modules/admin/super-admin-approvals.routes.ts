import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import type { AppEnv } from "../../config/env.js";
import { withDbContext } from "../../db/client.js";
import {
  adminNotifications,
  clinicMembers,
  medicalFiles,
  patientConsents,
  patientProfiles,
  pendingAdminActions,
  userSessions,
  users,
  userTotpSecrets,
} from "../../db/schema.js";
import { getValkey } from "../../infra/valkey.js";
import {
  computeBlindIndex,
  type PatientEnvelopeCrypto,
} from "../../security/crypto/index.js";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import { writeAuditLog, writeSystemAuditLog } from "../audit/audit.service.js";
import { NULLIFIED_TELEMETRY_FIELDS } from "../../services/clientMetadata.js";
import { emitAdminEvent } from "../../services/adminRealtime.js";
import {
  executeApprovedAdminAction,
  formatAdminActionSummary,
} from "./maker-checker.service.js";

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

export interface SuperAdminPluginDeps {
  guards: ReturnType<typeof createAuthGuards>;
  env: AppEnv;
  envelopeCrypto: PatientEnvelopeCrypto;
}

export function createSuperAdminApprovalsRoutes(
  deps: SuperAdminPluginDeps,
): FastifyPluginAsyncZod {
  const { guards, env, envelopeCrypto } = deps;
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

            const [insertedNotif] = await tx
              .insert(adminNotifications)
              .values({
                recipientUserId: locked.requestedByAdminId,
                type: "REQUEST_APPROVED",
                title: "Request approved",
                message: `Your request to ${formatAdminActionSummary(locked.actionType).toLowerCase()} was approved.`,
                relatedApprovalId: locked.id,
              })
              .returning();

            return {
              actionType: locked.actionType,
              targetResource: locked.targetResource,
              requestedByAdminId: locked.requestedByAdminId,
              notification: insertedNotif
                ? {
                    id: insertedNotif.id,
                    type: insertedNotif.type,
                    title: insertedNotif.title,
                    message: insertedNotif.message,
                    relatedApprovalId: insertedNotif.relatedApprovalId,
                    readAt: null,
                    createdAt: insertedNotif.createdAt.toISOString(),
                  }
                : null,
              result: exec.result,
              revokedSessionIds: exec.revokedSessionIds,
            };
          },
        );

        for (const sid of outcome.revokedSessionIds) {
          await valkey.set(`session:revoked:${sid}`, "1", "EX", 900);
        }

        // Emit real-time SSE signals after commit
        emitAdminEvent({
          audience: "SUPER_ADMIN",
          type: "approvals_updated",
          payload: { approvalId },
        });
        if (outcome.notification) {
          emitAdminEvent({
            audience: { userId: outcome.requestedByAdminId },
            type: "notification_created",
            payload: { notification: outcome.notification },
          });
        }
        emitAdminEvent({
          audience: { userId: outcome.requestedByAdminId },
          type: "my_requests_updated",
          payload: { approvalId, status: "APPROVED" },
        });
        if (outcome.targetResource === "user") {
          emitAdminEvent({ audience: "ALL_ADMINS", type: "users_updated" });
        } else if (
          outcome.targetResource === "clinic" ||
          outcome.targetResource === "clinic_credits" ||
          outcome.targetResource === "clinic_knowledge"
        ) {
          emitAdminEvent({ audience: "ALL_ADMINS", type: "clinics_updated" });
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

        const rejectOutcome = await withDbContext(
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

            const cleanReason = body.reason?.trim();
            const [insertedNotif] = await tx
              .insert(adminNotifications)
              .values({
                recipientUserId: locked.requestedByAdminId,
                type: "REQUEST_REJECTED",
                title: "Request rejected",
                message: cleanReason
                  ? `Your request was rejected: ${cleanReason}`
                  : `Your request to ${formatAdminActionSummary(locked.actionType).toLowerCase()} was rejected.`,
                relatedApprovalId: locked.id,
              })
              .returning();

            return {
              requestedByAdminId: locked.requestedByAdminId,
              notification: insertedNotif
                ? {
                    id: insertedNotif.id,
                    type: insertedNotif.type,
                    title: insertedNotif.title,
                    message: insertedNotif.message,
                    relatedApprovalId: insertedNotif.relatedApprovalId,
                    readAt: null,
                    createdAt: insertedNotif.createdAt.toISOString(),
                  }
                : null,
            };
          },
        );

        emitAdminEvent({
          audience: "SUPER_ADMIN",
          type: "approvals_updated",
          payload: { approvalId },
        });
        if (rejectOutcome.notification) {
          emitAdminEvent({
            audience: { userId: rejectOutcome.requestedByAdminId },
            type: "notification_created",
            payload: { notification: rejectOutcome.notification },
          });
        }
        emitAdminEvent({
          audience: { userId: rejectOutcome.requestedByAdminId },
          type: "my_requests_updated",
          payload: { approvalId, status: "REJECTED" },
        });

        return {
          status: "REJECTED" as const,
          approvalId,
        };
      },
    );

    // -------------------------------------------------------------------------
    // DELETE /api/v1/super-admin/users/:userId
    // Exclusively for SUPER_ADMIN (+ verified TOTP + CSRF).
    // Any unauthenticated, PATIENT, CLINIC, or regular PLATFORM_ADMIN caller
    // receives 403 Forbidden + CRITICAL UNAUTHORIZED_ACCOUNT_DELETE_ATTEMPT log.
    // -------------------------------------------------------------------------
    app.delete(
      "/users/:userId",
      {
        preHandler: [
          async (request, reply) => {
            const targetUserId = (request.params as { userId?: string })?.userId ?? null;
            let authed = false;
            try {
              await (guards.requireAuth as unknown as (
                req: typeof request,
                rep: typeof reply,
              ) => Promise<void>)(request, reply);
              authed = true;
            } catch {
              authed = false;
            }

            const actor = authed ? request.actor : undefined;
            if (!actor || actor.role !== "SUPER_ADMIN") {
              await writeSystemAuditLog({
                actorUserId: actor?.userId ?? null,
                actorRole: actor?.role ?? "ANONYMOUS",
                action: "UNAUTHORIZED_ACCOUNT_DELETE_ATTEMPT",
                resourceType: "user",
                resourceId: targetUserId,
                metadata: {
                  severity: "CRITICAL",
                  method: "DELETE",
                  routePath: "/api/v1/super-admin/users/:userId",
                  authenticated: Boolean(actor),
                },
              });
              throw new ForbiddenError(
                "Only the Super Admin may permanently remove user accounts",
                "SUPER_ADMIN_ONLY_DELETE",
              );
            }

            if (!actor.mfa) {
              throw new ForbiddenError(
                "Two-factor authentication (TOTP) is required",
                "MFA_REQUIRED",
              );
            }
          },
          guards.requireCsrfProtection,
        ],
        schema: {
          tags: ["Super Admin / Users"],
          summary:
            "Permanently remove and crypto-shred a user account (SUPER_ADMIN only)",
          params: z.object({ userId: z.string().uuid() }),
          response: {
            200: z.object({
              deleted: z.literal(true),
              userId: z.string().uuid(),
              shreddedPatientProfile: z.boolean(),
              revokedSessionsCount: z.number().int(),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const targetUserId = request.params.userId;

        // Block self-deletion strictly
        if (targetUserId === actor.userId) {
          throw new BadRequestError(
            "Super Admin cannot delete their own account",
            "SELF_DELETE_FORBIDDEN",
          );
        }

        const valkey = getValkey();

        const outcome = await withDbContext(
          { userId: actor.userId, role: "SUPER_ADMIN" },
          async (tx) => {
            const [target] = await tx
              .select({
                id: users.id,
                role: users.role,
                isActive: users.isActive,
              })
              .from(users)
              .where(eq(users.id, targetUserId))
              .limit(1);

            if (!target) {
              throw new NotFoundError("User not found");
            }
            if (target.role === "SUPER_ADMIN") {
              throw new ForbiddenError(
                "Cannot delete the Super Admin account",
                "SUPER_ADMIN_TARGET_FORBIDDEN",
              );
            }

            // 1. If target has a patient profile, run the full GDPR crypto-shredding pipeline
            const [profile] = await tx
              .select({ id: patientProfiles.id })
              .from(patientProfiles)
              .where(eq(patientProfiles.userId, targetUserId))
              .limit(1);

            if (profile) {
              await envelopeCrypto.cryptoShredPatient(tx, profile.id);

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
                .update(medicalFiles)
                .set({ deletedAt: new Date() })
                .where(
                  and(
                    eq(medicalFiles.patientId, profile.id),
                    isNull(medicalFiles.deletedAt),
                  ),
                );
            }

            // 2. Remove clinic staff memberships & TOTP secrets
            await tx
              .delete(clinicMembers)
              .where(eq(clinicMembers.userId, targetUserId));
            await tx
              .delete(userTotpSecrets)
              .where(eq(userTotpSecrets.userId, targetUserId));

            // 3. Revoke all active sessions & refresh tokens
            const revokedSessions = await tx
              .update(userSessions)
              .set({ revokedAt: new Date() })
              .where(
                and(
                  eq(userSessions.userId, targetUserId),
                  isNull(userSessions.revokedAt),
                ),
              )
              .returning({ id: userSessions.id });

            // 4. Permanently scrub & deactivate the account so login always returns "Invalid credentials"
            const erasedEmail = `erased-${target.id}@anonymized.local`;
            await tx
              .update(users)
              .set({
                isActive: false,
                emailNormalized: erasedEmail,
                emailBlindIdx: computeBlindIndex(
                  erasedEmail,
                  env.SYC_BLIND_INDEX_PEPPER_HEX,
                ),
                phoneBlindIdx: null,
                passwordHash: "SHREDDED_ACCOUNT_LOCKED",
                ...NULLIFIED_TELEMETRY_FIELDS,
                updatedAt: new Date(),
              })
              .where(eq(users.id, target.id));

            // 5. Immutable audit log
            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "SUPER_ADMIN",
              action: "SUPER_ADMIN_USER_DELETED",
              resourceType: "user",
              resourceId: target.id,
              metadata: {
                actorId: actor.userId,
                targetUserId: target.id,
                targetRole: target.role,
                shreddedPatientProfile: Boolean(profile),
                revokedSessionsCount: revokedSessions.length,
                deletedAt: new Date().toISOString(),
              },
            });

            return {
              shreddedPatientProfile: Boolean(profile),
              revokedSessionIds: revokedSessions.map((s) => s.id),
            };
          },
        );

        for (const sid of outcome.revokedSessionIds) {
          await valkey.set(`session:revoked:${sid}`, "1", "EX", 900);
        }

        emitAdminEvent({ audience: "ALL_ADMINS", type: "users_updated" });

        return {
          deleted: true as const,
          userId: targetUserId,
          shreddedPatientProfile: outcome.shreddedPatientProfile,
          revokedSessionsCount: outcome.revokedSessionIds.length,
        };
      },
    );
  };
}
