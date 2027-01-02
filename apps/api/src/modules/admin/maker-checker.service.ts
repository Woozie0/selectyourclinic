import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { withDbContext, type AppDatabase } from "../../db/client.js";
import {
  adminNotifications,
  clinicKnowledgeEntries,
  clinicMembers,
  clinics,
  creditLedger,
  patientGuides,
  pendingAdminActions,
  userSessions,
  users,
} from "../../db/schema.js";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../security/errors.js";
import type { AuthenticatedActor } from "../../security/http-guards.js";
import { writeAuditLog } from "../audit/audit.service.js";
import { emitAdminEvent } from "../../services/adminRealtime.js";
import { z } from "zod";

export const PendingApprovalResponseSchema = z.object({
  status: z.literal("pending_approval"),
  approvalId: z.string().uuid(),
  message: z.string(),
});

export interface AdminMutationMeta {
  actionType: string;
  targetResource: string;
  targetId: string | null;
  targetUserId?: string | null;
}

export const ADMIN_ACTION_LABELS: Record<string, string> = {
  ADMIN_USER_STATUS_UPDATED: "update user account status",
  ADMIN_USER_ROLE_UPDATED: "change a user role or clinic assignment",
  ADMIN_SESSIONS_REVOKED: "revoke active user sessions",
  ADMIN_CLINIC_CREATED: "create a partner clinic",
  ADMIN_CLINIC_UPDATED: "update partner clinic details",
  CLINIC_VERIFICATION_UPDATED: "change clinic verification status",
  ADMIN_CREDITS_ADJUSTED: "adjust clinic credits",
  ADMIN_GUIDE_UPDATED: "update a patient guide profile",
  CLINIC_KNOWLEDGE_CREATED: "add a clinic knowledge entry",
  CLINIC_KNOWLEDGE_DELETED: "remove a clinic knowledge entry",
};

export function formatAdminActionSummary(actionType: string): string {
  const phrase = ADMIN_ACTION_LABELS[actionType] ?? "make an administrative change";
  return phrase.charAt(0).toUpperCase() + phrase.slice(1);
}

export function sha256Payload(payload: unknown): string {
  const canonical = JSON.stringify(payload ?? {});
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/**
 * Target Shield:
 * Checks whether a target user ID belongs to the SUPER_ADMIN account.
 * If the caller is not SUPER_ADMIN, persists a CRITICAL audit log in an
 * independent transaction (so it survives the 403 rollback) and throws 403.
 */
export async function assertNotSuperAdminTarget(
  actor: AuthenticatedActor,
  targetUserId: string | null | undefined,
  context: { routePath: string; method: string; attemptedAction?: string },
): Promise<void> {
  if (!targetUserId) return;

  const target = await withDbContext(
    { userId: actor.userId, role: actor.role },
    async (tx) => {
      const [row] = await tx
        .select({ id: users.id, role: users.role })
        .from(users)
        .where(eq(users.id, targetUserId))
        .limit(1);
      return row ?? null;
    },
  );

  if (target && target.role === "SUPER_ADMIN" && actor.role !== "SUPER_ADMIN") {
    await withDbContext(
      { userId: actor.userId, role: "PLATFORM_ADMIN" },
      async (tx) => {
        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: "UNAUTHORIZED_SUPER_ADMIN_TARGET_ATTEMPT",
          resourceType: "user",
          resourceId: target.id,
          metadata: {
            severity: "CRITICAL",
            method: context.method,
            routePath: context.routePath,
            attemptedAction: context.attemptedAction ?? "unknown",
          },
        });
      },
    );

    throw new ForbiddenError(
      "This account is protected and cannot be modified by your role",
      "SUPER_ADMIN_TARGET_FORBIDDEN",
    );
  }
}

/**
 * Also block any attempt by any role (even SUPER_ADMIN via API) to assign
 * or promote another account to SUPER_ADMIN, preserving the single-founder lock.
 */
export async function assertNotSuperAdminPromotion(
  actor: AuthenticatedActor,
  requestedRole: unknown,
  context: { routePath: string; method: string; targetId?: string | null },
): Promise<void> {
  if (requestedRole === "SUPER_ADMIN") {
    await withDbContext(
      { userId: actor.userId, role: actor.role },
      async (tx) => {
        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          action: "UNAUTHORIZED_SUPER_ADMIN_TARGET_ATTEMPT",
          resourceType: "user",
          resourceId: context.targetId ?? null,
          metadata: {
            severity: "CRITICAL",
            method: context.method,
            routePath: context.routePath,
            reason: "SINGLE_SUPER_ADMIN_EXCLUSIVITY",
          },
        });
      },
    );
    throw new ForbiddenError(
      "Only a single founder Super Admin account may exist",
      "SUPER_ADMIN_EXCLUSIVITY_VIOLATION",
    );
  }
}

/**
 * Maps an incoming `/api/v1/admin/*` mutating route pattern + params to a
 * deterministic Maker-Checker action descriptor.
 */
export function classifyAdminMutation(
  method: string,
  routePattern: string,
  params: Record<string, string | undefined>,
): AdminMutationMeta {
  const m = method.toUpperCase();
  const normalized = routePattern.replace(/^\/api\/v1\/admin/, "");

  if (m === "PATCH" && normalized === "/users/:userId/status") {
    return {
      actionType: "ADMIN_USER_STATUS_UPDATED",
      targetResource: "user",
      targetId: params.userId ?? null,
      targetUserId: params.userId ?? null,
    };
  }
  if (m === "PATCH" && normalized === "/users/:userId/role") {
    return {
      actionType: "ADMIN_USER_ROLE_UPDATED",
      targetResource: "user",
      targetId: params.userId ?? null,
      targetUserId: params.userId ?? null,
    };
  }
  if (m === "POST" && normalized === "/users/:userId/revoke-sessions") {
    return {
      actionType: "ADMIN_SESSIONS_REVOKED",
      targetResource: "user",
      targetId: params.userId ?? null,
      targetUserId: params.userId ?? null,
    };
  }
  if (m === "POST" && normalized === "/clinics") {
    return {
      actionType: "ADMIN_CLINIC_CREATED",
      targetResource: "clinic",
      targetId: null,
    };
  }
  if (m === "PATCH" && normalized === "/clinics/:clinicId") {
    return {
      actionType: "ADMIN_CLINIC_UPDATED",
      targetResource: "clinic",
      targetId: params.clinicId ?? null,
    };
  }
  if (m === "PATCH" && normalized === "/clinics/:clinicId/verification") {
    return {
      actionType: "CLINIC_VERIFICATION_UPDATED",
      targetResource: "clinic",
      targetId: params.clinicId ?? null,
    };
  }
  if (m === "POST" && normalized === "/clinics/:clinicId/credits") {
    return {
      actionType: "ADMIN_CREDITS_ADJUSTED",
      targetResource: "clinic_credits",
      targetId: params.clinicId ?? null,
    };
  }
  if (m === "PATCH" && normalized === "/guides/:guideId") {
    return {
      actionType: "ADMIN_GUIDE_UPDATED",
      targetResource: "guide",
      targetId: params.guideId ?? null,
    };
  }
  if (m === "POST" && normalized === "/clinics/:clinicId/knowledge") {
    return {
      actionType: "CLINIC_KNOWLEDGE_CREATED",
      targetResource: "clinic_knowledge",
      targetId: params.clinicId ?? null,
    };
  }
  if (m === "DELETE" && normalized === "/clinics/:clinicId/knowledge/:entryId") {
    return {
      actionType: "CLINIC_KNOWLEDGE_DELETED",
      targetResource: "clinic_knowledge",
      targetId: params.entryId ?? null,
    };
  }

  return {
    actionType: `ADMIN_${m}_${normalized.replace(/[^a-zA-Z0-9]+/g, "_").toUpperCase()}`,
    targetResource: "admin_resource",
    targetId: Object.values(params).find(Boolean) ?? null,
  };
}

export async function queueAdminActionForApproval(
  actor: AuthenticatedActor,
  input: {
    method: string;
    routePath: string;
    actionType: string;
    targetResource: string;
    targetId: string | null;
    payloadJson: Record<string, unknown>;
  },
): Promise<{ status: "pending_approval"; approvalId: string; message: string }> {
  const payloadHash = sha256Payload({
    method: input.method,
    routePath: input.routePath,
    actionType: input.actionType,
    targetResource: input.targetResource,
    targetId: input.targetId,
    payloadJson: input.payloadJson,
  });

  const inserted = await withDbContext(
    { userId: actor.userId, role: "PLATFORM_ADMIN" },
    async (tx) => {
      const [row] = await tx
        .insert(pendingAdminActions)
        .values({
          requestedByAdminId: actor.userId,
          method: input.method.toUpperCase(),
          routePath: input.routePath,
          actionType: input.actionType,
          targetResource: input.targetResource,
          targetId: input.targetId,
          payloadJson: input.payloadJson,
          payloadHash,
          status: "PENDING",
        })
        .returning({ id: pendingAdminActions.id });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "ADMIN_ACTION_QUEUED",
        resourceType: input.targetResource,
        resourceId: input.targetId,
        metadata: {
          approvalId: row!.id,
          actionType: input.actionType,
          method: input.method.toUpperCase(),
          routePath: input.routePath,
          payloadHash,
        },
      });

      // Notify the single SUPER_ADMIN of the new pending approval request
      const [superAdmin] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.role, "SUPER_ADMIN"))
        .limit(1);

      let createdNotification: {
        id: string;
        type: "APPROVAL_REQUESTED";
        title: string;
        message: string;
        relatedApprovalId: string | null;
        readAt: null;
        createdAt: string;
      } | null = null;

      if (superAdmin) {
        const [requester] = await tx
          .select({ emailNormalized: users.emailNormalized })
          .from(users)
          .where(eq(users.id, actor.userId))
          .limit(1);

        const requesterLabel = requester?.emailNormalized
          ? requester.emailNormalized.split("@")[0] || requester.emailNormalized
          : "An admin";
        const actionPhrase =
          ADMIN_ACTION_LABELS[input.actionType] ?? "make an administrative change";

        const notifId = randomUUID();
        const notifCreatedAt = new Date();
        const notifTitle = "Approval requested";
        const notifMessage = `${requesterLabel} requested to ${actionPhrase}`;

        await tx.insert(adminNotifications).values({
          id: notifId,
          recipientUserId: superAdmin.id,
          type: "APPROVAL_REQUESTED",
          title: notifTitle,
          message: notifMessage,
          relatedApprovalId: row!.id,
          createdAt: notifCreatedAt,
        });

        createdNotification = {
          id: notifId,
          type: "APPROVAL_REQUESTED",
          title: notifTitle,
          message: notifMessage,
          relatedApprovalId: row!.id,
          readAt: null,
          createdAt: notifCreatedAt.toISOString(),
        };
      }

      return { id: row!.id, createdNotification };
    },
  );

  // Emit real-time SSE signals after transaction commits
  if (inserted.createdNotification) {
    emitAdminEvent({
      audience: "SUPER_ADMIN",
      type: "notification_created",
      payload: { notification: inserted.createdNotification },
    });
  }
  emitAdminEvent({
    audience: "SUPER_ADMIN",
    type: "approvals_updated",
    payload: { approvalId: inserted.id },
  });
  emitAdminEvent({
    audience: { userId: actor.userId },
    type: "my_requests_updated",
    payload: { approvalId: inserted.id },
  });

  return {
    status: "pending_approval",
    approvalId: inserted.id,
    message: "Submitted for Super Admin approval. No changes are live yet.",
  };
}

/**
 * Atomically executes a validated `pending_admin_actions` record inside the
 * SUPER_ADMIN approval transaction.
 */
export async function executeApprovedAdminAction(
  tx: AppDatabase,
  reviewerActor: AuthenticatedActor,
  pending: typeof pendingAdminActions.$inferSelect,
): Promise<{ result: Record<string, unknown>; revokedSessionIds: string[] }> {
  const payload = (pending.payloadJson ?? {}) as Record<string, unknown>;
  const body = (payload.body ?? {}) as Record<string, unknown>;
  const params = (payload.params ?? {}) as Record<string, string>;
  const revokedSessionIds: string[] = [];

  switch (pending.actionType) {
    case "ADMIN_USER_STATUS_UPDATED": {
      const userId = params.userId ?? pending.targetId;
      if (!userId) throw new BadRequestError("Missing target userId");
      const isActive = Boolean(body.isActive);

      const [target] = await tx
        .select({ id: users.id, role: users.role })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (!target) throw new NotFoundError("User not found");
      if (target.role === "SUPER_ADMIN") {
        throw new ForbiddenError(
          "Cannot change Super Admin status via approval queue",
          "SUPER_ADMIN_TARGET_FORBIDDEN",
        );
      }

      const [updated] = await tx
        .update(users)
        .set({ isActive, updatedAt: new Date() })
        .where(eq(users.id, userId))
        .returning({ id: users.id, isActive: users.isActive });

      if (!isActive) {
        const revoked = await tx
          .update(userSessions)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(userSessions.userId, userId),
              isNull(userSessions.revokedAt),
            ),
          )
          .returning({ id: userSessions.id });
        for (const r of revoked) revokedSessionIds.push(r.id);
      }

      return { result: { userId: updated!.id, isActive: updated!.isActive }, revokedSessionIds };
    }

    case "ADMIN_USER_ROLE_UPDATED": {
      const userId = params.userId ?? pending.targetId;
      if (!userId) throw new BadRequestError("Missing target userId");
      const nextRole = String(body.role ?? "") as
        | "PATIENT"
        | "CLINIC_ADMIN"
        | "CLINIC_STAFF"
        | "PATIENT_GUIDE"
        | "PLATFORM_ADMIN";

      if (String(body.role) === "SUPER_ADMIN") {
        throw new ForbiddenError(
          "Only a single founder Super Admin account may exist",
          "SUPER_ADMIN_EXCLUSIVITY_VIOLATION",
        );
      }

      const [target] = await tx
        .select({ id: users.id, role: users.role, emailNormalized: users.emailNormalized })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (!target) throw new NotFoundError("User not found");
      if (target.role === "SUPER_ADMIN") {
        throw new ForbiddenError(
          "Cannot change Super Admin role via approval queue",
          "SUPER_ADMIN_TARGET_FORBIDDEN",
        );
      }

      await tx
        .update(users)
        .set({ role: nextRole, updatedAt: new Date() })
        .where(eq(users.id, userId));

      if (
        (nextRole === "CLINIC_ADMIN" || nextRole === "CLINIC_STAFF") &&
        typeof body.clinicId === "string"
      ) {
        await tx.delete(clinicMembers).where(eq(clinicMembers.userId, userId));
        await tx.insert(clinicMembers).values({
          clinicId: body.clinicId,
          userId,
          memberRole: nextRole,
        });
      }

      return { result: { userId, role: nextRole }, revokedSessionIds };
    }

    case "ADMIN_SESSIONS_REVOKED": {
      const userId = params.userId ?? pending.targetId;
      if (!userId) throw new BadRequestError("Missing target userId");

      const [target] = await tx
        .select({ id: users.id, role: users.role })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (!target) throw new NotFoundError("User not found");
      if (target.role === "SUPER_ADMIN") {
        throw new ForbiddenError(
          "Cannot revoke Super Admin sessions via approval queue",
          "SUPER_ADMIN_TARGET_FORBIDDEN",
        );
      }

      const revoked = await tx
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(userSessions.userId, userId),
            isNull(userSessions.revokedAt),
          ),
        )
        .returning({ id: userSessions.id });
      for (const r of revoked) revokedSessionIds.push(r.id);

      return { result: { userId, revokedCount: revoked.length }, revokedSessionIds };
    }

    case "ADMIN_CLINIC_CREATED": {
      const slug = String(body.slug ?? "").trim().toLowerCase();
      const [existing] = await tx
        .select({ id: clinics.id })
        .from(clinics)
        .where(eq(clinics.slug, slug))
        .limit(1);
      if (existing) {
        throw new ConflictError("A clinic with this slug already exists");
      }

      const [inserted] = await tx
        .insert(clinics)
        .values({
          slug,
          name: String(body.name ?? ""),
          legalName: String(body.legalName ?? ""),
          countryCode: String(body.countryCode ?? "TR"),
          city: String(body.city ?? ""),
          district: String(body.district ?? ""),
          languagesSpoken: Array.isArray(body.languagesSpoken)
            ? (body.languagesSpoken as string[]).map((l) => l.toLowerCase())
            : ["en"],
          aftercarePolicy: String(body.aftercarePolicy ?? ""),
          verificationStatus:
            (body.verificationStatus as "PENDING" | "VERIFIED" | "SUSPENDED") ??
            "VERIFIED",
        })
        .returning({
          id: clinics.id,
          slug: clinics.slug,
          name: clinics.name,
          verificationStatus: clinics.verificationStatus,
        });

      return { result: inserted!, revokedSessionIds };
    }

    case "ADMIN_CLINIC_UPDATED": {
      const clinicId = params.clinicId ?? pending.targetId;
      if (!clinicId) throw new BadRequestError("Missing clinicId");

      const updateFields: Record<string, unknown> = { updatedAt: new Date() };
      for (const key of [
        "name",
        "legalName",
        "city",
        "district",
        "countryCode",
        "aftercarePolicy",
        "verificationStatus",
      ] as const) {
        if (body[key] !== undefined) {
          updateFields[key] = body[key];
        }
      }
      if (Array.isArray(body.languagesSpoken)) {
        updateFields.languagesSpoken = (body.languagesSpoken as string[]).map((l) =>
          l.toLowerCase(),
        );
      }

      const [updated] = await tx
        .update(clinics)
        .set(updateFields)
        .where(eq(clinics.id, clinicId))
        .returning({
          id: clinics.id,
          name: clinics.name,
          verificationStatus: clinics.verificationStatus,
        });
      if (!updated) throw new NotFoundError("Clinic not found");
      return { result: updated, revokedSessionIds };
    }

    case "CLINIC_VERIFICATION_UPDATED": {
      const clinicId = params.clinicId ?? pending.targetId;
      if (!clinicId) throw new BadRequestError("Missing clinicId");
      const verificationStatus = body.verificationStatus as
        | "PENDING"
        | "VERIFIED"
        | "SUSPENDED";

      const [updated] = await tx
        .update(clinics)
        .set({ verificationStatus, updatedAt: new Date() })
        .where(eq(clinics.id, clinicId))
        .returning({
          id: clinics.id,
          name: clinics.name,
          verificationStatus: clinics.verificationStatus,
        });
      if (!updated) throw new NotFoundError("Clinic not found");
      return { result: updated, revokedSessionIds };
    }

    case "ADMIN_CREDITS_ADJUSTED": {
      const clinicId = params.clinicId ?? pending.targetId;
      if (!clinicId) throw new BadRequestError("Missing clinicId");
      const delta = Number(body.delta ?? 0);
      if (!Number.isInteger(delta) || delta === 0) {
        throw new BadRequestError("Delta must be a non-zero integer");
      }

      const [clinic] = await tx
        .select({ id: clinics.id })
        .from(clinics)
        .where(eq(clinics.id, clinicId))
        .limit(1);
      if (!clinic) throw new NotFoundError("Clinic not found");

      const [latest] = await tx
        .select({ balanceAfter: creditLedger.balanceAfter })
        .from(creditLedger)
        .where(eq(creditLedger.clinicId, clinicId))
        .orderBy(desc(creditLedger.createdAt), desc(creditLedger.id))
        .limit(1);

      const nextBalance = (latest?.balanceAfter ?? 0) + delta;
      if (nextBalance < 0) {
        throw new BadRequestError("Insufficient credit balance");
      }

      await tx.insert(creditLedger).values({
        clinicId,
        delta,
        balanceAfter: nextBalance,
        reason: "ADMIN_ADJUSTMENT",
        idempotencyKey: `approval_${pending.id}_${randomUUID()}`,
        referenceId: reviewerActor.userId,
      });

      return {
        result: { clinicId, delta, balanceAfter: nextBalance },
        revokedSessionIds,
      };
    }

    case "ADMIN_GUIDE_UPDATED": {
      const guideId = params.guideId ?? pending.targetId;
      if (!guideId) throw new BadRequestError("Missing guideId");

      const updateFields: Record<string, unknown> = { updatedAt: new Date() };
      for (const key of [
        "displayName",
        "phoneE164",
        "whatsappE164",
        "isActive",
      ] as const) {
        if (body[key] !== undefined) updateFields[key] = body[key];
      }
      if (Array.isArray(body.languages)) {
        updateFields.languages = body.languages;
      }

      const [updated] = await tx
        .update(patientGuides)
        .set(updateFields)
        .where(eq(patientGuides.id, guideId))
        .returning({ id: patientGuides.id, displayName: patientGuides.displayName });
      if (!updated) throw new NotFoundError("Guide not found");
      return { result: updated, revokedSessionIds };
    }

    case "CLINIC_KNOWLEDGE_CREATED": {
      const clinicId = params.clinicId ?? pending.targetId;
      if (!clinicId) throw new BadRequestError("Missing clinicId");

      const title = String(body.title ?? "");
      const content = String(body.body ?? body.content ?? "");
      const tags = Array.isArray(body.tags) ? (body.tags as string[]) : [];
      const [inserted] = await tx
        .insert(clinicKnowledgeEntries)
        .values({
          clinicId,
          entryType: (body.entryType as "SPECIALTY" | "HIGHLIGHT" | "PRACTITIONER" | "FAQ") ?? "HIGHLIGHT",
          title,
          body: content,
          tags,
          anxietyFriendly: Boolean(body.anxietyFriendly),
          sedationAvailable: Boolean(body.sedationAvailable),
          inHouseLab: Boolean(body.inHouseLab),
          vipTransfer: Boolean(body.vipTransfer),
          searchText: [title, content, ...tags].join(" ").trim(),
        })
        .returning({
          id: clinicKnowledgeEntries.id,
          title: clinicKnowledgeEntries.title,
        });
      return { result: inserted!, revokedSessionIds };
    }

    case "CLINIC_KNOWLEDGE_DELETED": {
      const entryId = params.entryId ?? pending.targetId;
      if (!entryId) throw new BadRequestError("Missing entryId");

      const deleted = await tx
        .delete(clinicKnowledgeEntries)
        .where(eq(clinicKnowledgeEntries.id, entryId))
        .returning({ id: clinicKnowledgeEntries.id });
      if (deleted.length === 0) throw new NotFoundError("Knowledge entry not found");
      return { result: { deletedId: entryId }, revokedSessionIds };
    }

    default:
      throw new BadRequestError(`Unsupported pending action type: ${pending.actionType}`);
  }
}
