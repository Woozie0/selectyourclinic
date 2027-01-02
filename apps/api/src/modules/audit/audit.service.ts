import type { UserRole } from "@syc/shared-types";
import { withDbContext, type AppDatabase } from "../../db/client.js";
import { auditLogs } from "../../db/schema.js";

export type AuditAction =
  | "AUTH_LOGIN_SUCCESS"
  | "AUTH_LOGIN_FAILED"
  | "AUTH_TOKEN_REUSE_DETECTED"
  | "AUTH_MFA_ENABLED"
  | "AUTH_MFA_CHALLENGE_FAILED"
  | "PATIENT_REGISTERED"
  | "PATIENT_PROFILE_READ"
  | "PATIENT_PROFILE_UPDATED"
  | "PATIENT_EMAIL_UPDATED"
  | "PATIENT_CRYPTO_SHREDDED"
  | "CONSENT_GRANTED"
  | "CONSENT_REVOKED"
  | "CLINIC_PROFILE_UPDATED"
  | "CLINIC_TREATMENT_UPDATED"
  | "CLINIC_KNOWLEDGE_CREATED"
  | "CLINIC_KNOWLEDGE_DELETED"
  | "CLINIC_VERIFICATION_UPDATED"
  | "ADMIN_USER_STATUS_UPDATED"
  | "ADMIN_USER_ROLE_UPDATED"
  | "ADMIN_SESSIONS_REVOKED"
  | "ADMIN_CLINIC_CREATED"
  | "ADMIN_CLINIC_UPDATED"
  | "ADMIN_CREDITS_ADJUSTED"
  | "ADMIN_GUIDE_UPDATED"
  | "MATCH_OFFER_SENT"
  | "B2B_BOOST_PURCHASED"
  | "STRIPE_WEBHOOK_PROCESSED"
  | "MEDICAL_FILE_UPLOADED"
  | "MEDICAL_FILE_REJECTED"
  | "MEDICAL_FILE_ACCESSED"
  | "GUIDE_ASSIGNED"
  | "GUIDE_ASSIGNMENT_STATUS_UPDATED"
  | "CONSULTANT_ASSIGNED"
  | "CONSULTANT_FILE_SHARED"
  | "CONSULTANT_FILE_UNSHARED"
  | "CONSULTANT_MESSAGE_SENT"
  | "TEST_PATIENT_SESSION_START"
  | "TEST_PATIENT_RESET"
  | "TEST_PATIENT_SESSION_EXIT"
  | "SUPER_ADMIN_BOOTSTRAPPED"
  | "UNAUTHORIZED_SUPER_ADMIN_TARGET_ATTEMPT"
  | "ADMIN_ACTION_QUEUED"
  | "ADMIN_ACTION_APPROVED"
  | "ADMIN_ACTION_REJECTED"
  | "UNAUTHORIZED_ACCOUNT_DELETE_ATTEMPT"
  | "SUPER_ADMIN_USER_DELETED";

export interface AuditEntryInput {
  actorUserId?: string | null;
  actorRole?: UserRole | "ANONYMOUS" | null;
  action: AuditAction;
  resourceType: string;
  resourceId?: string | null;
  clinicId?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Writes an append-only audit record using an existing DB transaction.
 * Never store plaintext PHI/PII inside `metadata`.
 */
export async function writeAuditLog(
  db: AppDatabase,
  entry: AuditEntryInput,
): Promise<void> {
  await db.insert(auditLogs).values({
    actorUserId: entry.actorUserId ?? null,
    actorRole: entry.actorRole ?? null,
    action: entry.action,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId ?? null,
    clinicId: entry.clinicId ?? null,
    metadata: entry.metadata ?? {},
  });
}

/**
 * Convenience helper when logging security events outside an actor transaction
 * (e.g., failed login or refresh token reuse detection).
 */
export async function writeSystemAuditLog(
  entry: AuditEntryInput,
): Promise<void> {
  await withDbContext(
    {
      userId: entry.actorUserId ?? "00000000-0000-0000-0000-000000000000",
      role: "PLATFORM_ADMIN",
    },
    async (tx) => {
      await writeAuditLog(tx, entry);
    },
  );
}
