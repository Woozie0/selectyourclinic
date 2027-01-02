import { DENTAL_ANGLES } from "@syc/shared-types";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { AppEnv } from "../../config/env.js";
import { withDbContext } from "../../db/client.js";
import {
  consultantMessages,
  guideAssignments,
  medicalFiles,
  patientGuides,
  patientProfiles,
  users,
} from "../../db/schema.js";
import type { PatientEnvelopeCrypto } from "../../security/crypto/index.js";
import { NotFoundError } from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import type { StorageProvider } from "../../storage/storage-provider.js";
import { writeAuditLog } from "../audit/audit.service.js";
import { publishRealtimeEvent } from "../events/events.service.js";

const PRESIGNED_GET_TTL_SECONDS = 60;

const ConsultantMessageItemSchema = z.object({
  id: z.string().uuid(),
  senderRole: z.enum([
    "PATIENT",
    "CLINIC_ADMIN",
    "CLINIC_STAFF",
    "PATIENT_GUIDE",
    "PLATFORM_ADMIN",
    "SUPER_ADMIN",
  ]),
  isOwnMessage: z.boolean(),
  body: z.string(),
  attachedMedicalFileId: z.string().uuid().nullable(),
  attachedDentalAngle: z.enum(DENTAL_ANGLES).nullable(),
  createdAt: z.string(),
});

const SharedDentalFileSchema = z.object({
  id: z.string().uuid(),
  dentalAngle: z.enum(DENTAL_ANGLES),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  createdAt: z.string(),
});

const LEGACY_CONSULTANT_PHONE = "+905519954439";

function resolveConsultantPhone(
  stored: string | null | undefined,
  env: AppEnv,
): string {
  const trimmed = stored?.trim();
  if (!trimmed || trimmed === LEGACY_CONSULTANT_PHONE) {
    return env.TEST_CONSULTANT_PHONE;
  }
  return trimmed;
}

function formatWhatsappDigits(phoneE164: string): string {
  return phoneE164.replace(/[^0-9]/g, "");
}

function makeAnonymizedCaseCode(
  patientId: string,
  isTestAccount = false,
): string {
  const prefix = isTestAccount ? "SYCT" : "SYC";
  return `${prefix}-${patientId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
}

async function ensureActiveConsultantAssignment(
  patientUserId: string,
  env: AppEnv,
) {
  // 1. Lookup patient profile under PATIENT RLS
  const patientProfile = await withDbContext(
    { userId: patientUserId, role: "PATIENT" },
    async (tx) => {
      const [profile] = await tx
        .select({
          id: patientProfiles.id,
          preferredLocale: patientProfiles.preferredLocale,
        })
        .from(patientProfiles)
        .where(eq(patientProfiles.userId, patientUserId))
        .limit(1);
      if (!profile) {
        throw new NotFoundError("Patient profile not found");
      }
      return profile;
    },
  );

  // 2. Find or create active assignment to the single active testing consultant
  return withDbContext(
    { userId: patientUserId, role: "PLATFORM_ADMIN" },
    async (tx) => {
      const existing = await tx
        .select({
          assignmentId: guideAssignments.id,
          status: guideAssignments.status,
          guideId: patientGuides.id,
          guideUserId: patientGuides.userId,
          displayName: patientGuides.displayName,
          languages: patientGuides.languages,
          phoneE164: patientGuides.phoneE164,
          whatsappE164: patientGuides.whatsappE164,
        })
        .from(guideAssignments)
        .innerJoin(patientGuides, eq(guideAssignments.guideId, patientGuides.id))
        .where(
          and(
            eq(guideAssignments.patientId, patientProfile.id),
            eq(guideAssignments.status, "ACTIVE"),
          ),
        )
        .orderBy(desc(guideAssignments.assignedAt))
        .limit(1);

      if (existing.length > 0) {
        const row = existing[0]!;
        const phone = resolveConsultantPhone(row.phoneE164, env);
        const whatsapp = resolveConsultantPhone(row.whatsappE164 ?? phone, env);
        return {
          patientId: patientProfile.id,
          assignmentId: row.assignmentId,
          status: row.status,
          consultant: {
            id: row.guideId,
            userId: row.guideUserId,
            displayName: row.displayName,
            languages: row.languages,
            phoneE164: phone,
            whatsappE164: whatsapp,
            whatsappDigits: formatWhatsappDigits(whatsapp),
          },
        };
      }

      const [activeGuide] = await tx
        .select()
        .from(patientGuides)
        .where(eq(patientGuides.isAvailable, true))
        .limit(1);

      if (!activeGuide) {
        throw new NotFoundError(
          "No active clinic consultant available right now",
        );
      }

      const [created] = await tx
        .insert(guideAssignments)
        .values({
          patientId: patientProfile.id,
          guideId: activeGuide.id,
          preferredChannel: "IN_APP",
          status: "ACTIVE",
        })
        .returning();

      await writeAuditLog(tx, {
        actorUserId: patientUserId,
        actorRole: "PATIENT",
        action: "CONSULTANT_ASSIGNED",
        resourceType: "guide_assignment",
        resourceId: created!.id,
        metadata: { guideId: activeGuide.id },
      });

      const phone = resolveConsultantPhone(activeGuide.phoneE164, env);
      const whatsapp = resolveConsultantPhone(
        activeGuide.whatsappE164 ?? phone,
        env,
      );
      return {
        patientId: patientProfile.id,
        assignmentId: created!.id,
        status: created!.status,
        consultant: {
          id: activeGuide.id,
          userId: activeGuide.userId,
          displayName: activeGuide.displayName,
          languages: activeGuide.languages,
          phoneE164: phone,
          whatsappE164: whatsapp,
          whatsappDigits: formatWhatsappDigits(whatsapp),
        },
      };
    },
  );
}

export function createPatientConsultantChatRoutes(deps: {
  env: AppEnv;
  guards: ReturnType<typeof createAuthGuards>;
  envelopeCrypto: PatientEnvelopeCrypto;
}): FastifyPluginAsyncZod {
  return async (app) => {
    const patientOnly = [
      deps.guards.requireAuth,
      deps.guards.requireRoles(["PATIENT"]),
    ];

    // GET /api/v1/consultant-chat/thread
    app.get(
      "/thread",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Consultant Chat"],
          summary:
            "Get or initialize the patient's live encrypted thread with the active clinic consultant",
          response: {
            200: z.object({
              assignmentId: z.string().uuid(),
              status: z.enum(["ACTIVE", "CLOSED"]),
              anonymizedCaseCode: z.string(),
              consultant: z.object({
                id: z.string().uuid(),
                displayName: z.string(),
                languages: z.array(z.string()),
                phoneE164: z.string(),
                whatsappE164: z.string(),
                whatsappDigits: z.string(),
              }),
              messages: z.array(ConsultantMessageItemSchema),
              sharedDentalFiles: z.array(SharedDentalFileSchema),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const assignment = await ensureActiveConsultantAssignment(
          actor.userId,
          deps.env,
        );

        const data = await withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const msgRows = await tx
              .select()
              .from(consultantMessages)
              .where(
                eq(consultantMessages.assignmentId, assignment.assignmentId),
              )
              .orderBy(asc(consultantMessages.createdAt));

            const fileRows = await tx
              .select()
              .from(medicalFiles)
              .where(
                and(
                  eq(medicalFiles.patientId, assignment.patientId),
                  eq(medicalFiles.sharedWithConsultant, true),
                  isNull(medicalFiles.deletedAt),
                ),
              )
              .orderBy(desc(medicalFiles.createdAt));

            const angleByFileId = new Map(
              fileRows.map((f) => [f.id, f.dentalAngle]),
            );

            const messages = [];
            for (const row of msgRows) {
              const body = await deps.envelopeCrypto.decryptPatientMessage(
                tx,
                assignment.patientId,
                assignment.assignmentId,
                {
                  ciphertext: row.bodyCiphertext,
                  iv: row.bodyIv,
                  authTag: row.bodyAuthTag,
                },
              );
              messages.push({
                id: row.id,
                senderRole: row.senderRole,
                isOwnMessage: row.senderUserId === actor.userId,
                body,
                attachedMedicalFileId: row.attachedMedicalFileId,
                attachedDentalAngle: row.attachedMedicalFileId
                  ? (angleByFileId.get(row.attachedMedicalFileId) ?? null)
                  : null,
                createdAt: row.createdAt.toISOString(),
              });
            }

            return {
              messages,
              sharedDentalFiles: fileRows.map((f) => ({
                id: f.id,
                dentalAngle: f.dentalAngle,
                mimeType: f.mimeType,
                sizeBytes: f.sizeBytes,
                createdAt: f.createdAt.toISOString(),
              })),
            };
          },
        );

        const [userRow] = await withDbContext(
          { userId: actor.userId, role: "PLATFORM_ADMIN" },
          async (tx) =>
            tx
              .select({ isTestAccount: users.isTestAccount })
              .from(users)
              .where(eq(users.id, actor.userId))
              .limit(1),
        );

        return {
          assignmentId: assignment.assignmentId,
          status: assignment.status,
          anonymizedCaseCode: makeAnonymizedCaseCode(
            assignment.patientId,
            Boolean(userRow?.isTestAccount),
          ),
          consultant: {
            id: assignment.consultant.id,
            displayName: assignment.consultant.displayName,
            languages: assignment.consultant.languages,
            phoneE164: assignment.consultant.phoneE164,
            whatsappE164: assignment.consultant.whatsappE164,
            whatsappDigits: assignment.consultant.whatsappDigits,
          },
          messages: data.messages,
          sharedDentalFiles: data.sharedDentalFiles,
        };
      },
    );

    // POST /api/v1/consultant-chat/messages
    app.post(
      "/messages",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Consultant Chat"],
          summary:
            "Send a DEK-encrypted message (and optional guided dental photo attachment) to the active consultant",
          body: z.object({
            body: z.string().trim().min(1).max(3000),
            attachedMedicalFileId: z.string().uuid().optional(),
          }),
          response: { 201: ConsultantMessageItemSchema },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const assignment = await ensureActiveConsultantAssignment(
          actor.userId,
          deps.env,
        );

        const created = await withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            let attachedDentalAngle:
              | (typeof DENTAL_ANGLES)[number]
              | null = null;
            if (request.body.attachedMedicalFileId) {
              const [updatedFile] = await tx
                .update(medicalFiles)
                .set({ sharedWithConsultant: true })
                .where(
                  and(
                    eq(medicalFiles.id, request.body.attachedMedicalFileId),
                    eq(medicalFiles.patientId, assignment.patientId),
                    isNull(medicalFiles.deletedAt),
                  ),
                )
                .returning();
              if (!updatedFile) {
                throw new NotFoundError("Attached medical file not found");
              }
              attachedDentalAngle = updatedFile.dentalAngle;
              await writeAuditLog(tx, {
                actorUserId: actor.userId,
                actorRole: "PATIENT",
                action: "CONSULTANT_FILE_SHARED",
                resourceType: "medical_file",
                resourceId: updatedFile.id,
                metadata: { dentalAngle: updatedFile.dentalAngle },
              });
            }

            const encrypted = await deps.envelopeCrypto.encryptPatientMessage(
              tx,
              assignment.patientId,
              assignment.assignmentId,
              request.body.body,
            );

            const [inserted] = await tx
              .insert(consultantMessages)
              .values({
                assignmentId: assignment.assignmentId,
                patientId: assignment.patientId,
                senderUserId: actor.userId,
                senderRole: "PATIENT",
                bodyCiphertext: encrypted.ciphertext,
                bodyIv: encrypted.iv,
                bodyAuthTag: encrypted.authTag,
                keyVersion: encrypted.keyVersion,
                attachedMedicalFileId:
                  request.body.attachedMedicalFileId ?? null,
              })
              .returning();

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PATIENT",
              action: "CONSULTANT_MESSAGE_SENT",
              resourceType: "consultant_message",
              resourceId: inserted!.id,
              metadata: {
                hasAttachment: Boolean(request.body.attachedMedicalFileId),
              },
            });

            return {
              id: inserted!.id,
              senderRole: inserted!.senderRole,
              isOwnMessage: true,
              body: request.body.body,
              attachedMedicalFileId: inserted!.attachedMedicalFileId,
              attachedDentalAngle,
              createdAt: inserted!.createdAt.toISOString(),
            };
          },
        );

        await publishRealtimeEvent({
          userIds: [actor.userId, assignment.consultant.userId],
          type: "CONSULTANT_MESSAGE_RECEIVED",
          resourceId: assignment.assignmentId,
          summary: {
            messageId: created.id,
            senderRole: "PATIENT",
            hasAttachment: Boolean(created.attachedMedicalFileId),
          },
        });

        return reply.code(201).send(created);
      },
    );
  };
}

export function createGuideConsultantChatRoutes(deps: {
  guards: ReturnType<typeof createAuthGuards>;
  envelopeCrypto: PatientEnvelopeCrypto;
  storage: StorageProvider;
}): FastifyPluginAsyncZod {
  return async (app) => {
    const guideOnly = [
      deps.guards.requireAuth,
      deps.guards.requireMfaForPrivilegedRoles,
      deps.guards.requireRoles(["PATIENT_GUIDE"]),
    ];

    // GET /api/v1/guide/assignments/:assignmentId/messages
    app.get(
      "/assignments/:assignmentId/messages",
      {
        preHandler: guideOnly,
        schema: {
          tags: ["Patient Guides"],
          summary:
            "Read decrypted consultant chat messages and explicitly shared dental files for an assigned patient (RLS)",
          params: z.object({ assignmentId: z.string().uuid() }),
          response: {
            200: z.object({
              assignmentId: z.string().uuid(),
              patientId: z.string().uuid(),
              anonymizedCaseCode: z.string(),
              messages: z.array(ConsultantMessageItemSchema),
              sharedDentalFiles: z.array(SharedDentalFileSchema),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PATIENT_GUIDE" },
          async (tx) => {
            const [assignment] = await tx
              .select()
              .from(guideAssignments)
              .where(eq(guideAssignments.id, request.params.assignmentId))
              .limit(1);

            if (!assignment) {
              throw new NotFoundError("Assigned patient case not found");
            }

            const msgRows = await tx
              .select()
              .from(consultantMessages)
              .where(eq(consultantMessages.assignmentId, assignment.id))
              .orderBy(asc(consultantMessages.createdAt));

            const fileRows = await tx
              .select()
              .from(medicalFiles)
              .where(
                and(
                  eq(medicalFiles.patientId, assignment.patientId),
                  eq(medicalFiles.sharedWithConsultant, true),
                  isNull(medicalFiles.deletedAt),
                ),
              )
              .orderBy(desc(medicalFiles.createdAt));

            const angleByFileId = new Map(
              fileRows.map((f) => [f.id, f.dentalAngle]),
            );

            const messages = [];
            for (const row of msgRows) {
              const body = await deps.envelopeCrypto.decryptPatientMessage(
                tx,
                assignment.patientId,
                assignment.id,
                {
                  ciphertext: row.bodyCiphertext,
                  iv: row.bodyIv,
                  authTag: row.bodyAuthTag,
                },
              );
              messages.push({
                id: row.id,
                senderRole: row.senderRole,
                isOwnMessage: row.senderUserId === actor.userId,
                body,
                attachedMedicalFileId: row.attachedMedicalFileId,
                attachedDentalAngle: row.attachedMedicalFileId
                  ? (angleByFileId.get(row.attachedMedicalFileId) ?? null)
                  : null,
                createdAt: row.createdAt.toISOString(),
              });
            }

            return {
              assignmentId: assignment.id,
              patientId: assignment.patientId,
              anonymizedCaseCode: makeAnonymizedCaseCode(assignment.patientId),
              messages,
              sharedDentalFiles: fileRows.map((f) => ({
                id: f.id,
                dentalAngle: f.dentalAngle,
                mimeType: f.mimeType,
                sizeBytes: f.sizeBytes,
                createdAt: f.createdAt.toISOString(),
              })),
            };
          },
        );
      },
    );

    // POST /api/v1/guide/assignments/:assignmentId/messages
    app.post(
      "/assignments/:assignmentId/messages",
      {
        preHandler: guideOnly,
        schema: {
          tags: ["Patient Guides"],
          summary:
            "Send an encrypted consultant reply to an assigned patient with live SSE delivery",
          params: z.object({ assignmentId: z.string().uuid() }),
          body: z.object({ body: z.string().trim().min(1).max(3000) }),
          response: { 201: ConsultantMessageItemSchema },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const result = await withDbContext(
          { userId: actor.userId, role: "PATIENT_GUIDE" },
          async (tx) => {
            const [assignment] = await tx
              .select({
                id: guideAssignments.id,
                patientId: guideAssignments.patientId,
                patientUserId: patientProfiles.userId,
              })
              .from(guideAssignments)
              .innerJoin(
                patientProfiles,
                eq(guideAssignments.patientId, patientProfiles.id),
              )
              .where(eq(guideAssignments.id, request.params.assignmentId))
              .limit(1);

            if (!assignment) {
              throw new NotFoundError("Assigned patient case not found");
            }

            const encrypted = await deps.envelopeCrypto.encryptPatientMessage(
              tx,
              assignment.patientId,
              assignment.id,
              request.body.body,
            );

            const [inserted] = await tx
              .insert(consultantMessages)
              .values({
                assignmentId: assignment.id,
                patientId: assignment.patientId,
                senderUserId: actor.userId,
                senderRole: "PATIENT_GUIDE",
                bodyCiphertext: encrypted.ciphertext,
                bodyIv: encrypted.iv,
                bodyAuthTag: encrypted.authTag,
                keyVersion: encrypted.keyVersion,
              })
              .returning();

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PATIENT_GUIDE",
              action: "CONSULTANT_MESSAGE_SENT",
              resourceType: "consultant_message",
              resourceId: inserted!.id,
            });

            return {
              patientUserId: assignment.patientUserId,
              item: {
                id: inserted!.id,
                senderRole: inserted!.senderRole,
                isOwnMessage: true,
                body: request.body.body,
                attachedMedicalFileId: null,
                attachedDentalAngle: null,
                createdAt: inserted!.createdAt.toISOString(),
              },
            };
          },
        );

        await publishRealtimeEvent({
          userIds: [actor.userId, result.patientUserId],
          type: "CONSULTANT_MESSAGE_RECEIVED",
          resourceId: request.params.assignmentId,
          summary: {
            messageId: result.item.id,
            senderRole: "PATIENT_GUIDE",
          },
        });

        return reply.code(201).send(result.item);
      },
    );

    // GET /api/v1/guide/assignments/:assignmentId/files/:fileId/download-url
    app.get(
      "/assignments/:assignmentId/files/:fileId/download-url",
      {
        preHandler: guideOnly,
        schema: {
          tags: ["Patient Guides"],
          summary:
            "Generate audited 60s pre-signed download URL for a patient dental photo explicitly shared with the consultant",
          params: z.object({
            assignmentId: z.string().uuid(),
            fileId: z.string().uuid(),
          }),
          response: {
            200: z.object({
              url: z.string().url(),
              expiresInSeconds: z.literal(PRESIGNED_GET_TTL_SECONDS),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        return withDbContext(
          { userId: actor.userId, role: "PATIENT_GUIDE" },
          async (tx) => {
            const [assignment] = await tx
              .select({ patientId: guideAssignments.patientId })
              .from(guideAssignments)
              .where(eq(guideAssignments.id, request.params.assignmentId))
              .limit(1);

            if (!assignment) {
              throw new NotFoundError("Assigned patient case not found");
            }

            const [file] = await tx
              .select()
              .from(medicalFiles)
              .where(
                and(
                  eq(medicalFiles.id, request.params.fileId),
                  eq(medicalFiles.patientId, assignment.patientId),
                  eq(medicalFiles.sharedWithConsultant, true),
                  isNull(medicalFiles.deletedAt),
                ),
              )
              .limit(1);

            if (!file) {
              throw new NotFoundError(
                "Shared dental file not found or access not granted",
              );
            }

            const url = await deps.storage.createPresignedDownloadUrl({
              bucketKind: "medical",
              objectKey: file.objectKey,
              expiresInSeconds: PRESIGNED_GET_TTL_SECONDS,
            });

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PATIENT_GUIDE",
              action: "MEDICAL_FILE_ACCESSED",
              resourceType: "medical_file",
              resourceId: file.id,
              metadata: {
                dentalAngle: file.dentalAngle,
                via: "consultant_portal",
              },
            });

            return { url, expiresInSeconds: PRESIGNED_GET_TTL_SECONDS as 60 };
          },
        );
      },
    );
  };
}
