import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { DENTAL_ANGLES, type DentalAngle } from "@syc/shared-types";
import { withDbContext } from "../../db/client.js";
import {
  guideAssignments,
  matches,
  medicalFiles,
  messages,
  patientConsents,
  patientGuides,
  patientProfiles,
} from "../../db/schema.js";
import {
  computeBlindIndex,
  PatientDataShreddedError,
  type PatientEnvelopeCrypto,
} from "../../security/crypto/index.js";
import { getEnv } from "../../config/env.js";
import { NotFoundError } from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import { publishRealtimeEvent } from "../events/events.service.js";

const DecryptedMessageSchema = z.object({
  id: z.string().uuid(),
  matchId: z.string().uuid(),
  senderRole: z.enum([
    "PATIENT",
    "CLINIC_ADMIN",
    "CLINIC_STAFF",
    "PATIENT_GUIDE",
    "PLATFORM_ADMIN",
    "SUPER_ADMIN",
  ]),
  body: z.string(),
  attachedMedicalFileId: z.string().uuid().nullable(),
  attachedDentalAngle: z.enum(DENTAL_ANGLES).nullable(),
  createdAt: z.string(),
});

export function createMessagingRoutes(deps: {
  guards: ReturnType<typeof createAuthGuards>;
  envelopeCrypto: PatientEnvelopeCrypto;
}): FastifyPluginAsyncZod {
  return async (app) => {
    const participantAuth = [
      deps.guards.requireAuth,
      deps.guards.requireMfaForPrivilegedRoles,
      deps.guards.requireRoles([
        "PATIENT",
        "CLINIC_ADMIN",
        "CLINIC_STAFF",
        "PATIENT_GUIDE",
      ]),
    ];

    // POST /api/v1/matches/:matchId/messages
    app.post(
      "/:matchId/messages",
      {
        preHandler: participantAuth,
        schema: {
          tags: ["Messaging (E2E Encrypted)"],
          summary:
            "Send an encrypted message (patient DEK) on an authorized match",
          params: z.object({ matchId: z.string().uuid() }),
          body: z.object({
            body: z.string().min(1).max(4000),
            attachedMedicalFileId: z.string().uuid().optional(),
          }),
          response: { 201: DecryptedMessageSchema },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const env = getEnv();
        const result = await withDbContext(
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
              throw new NotFoundError(
                "Match not found or not accessible to your role",
              );
            }

            let attachedMedicalFileId: string | null = null;
            let attachedDentalAngle: DentalAngle | null = null;
            if (request.body.attachedMedicalFileId) {
              const [fileRow] = await tx
                .select({
                  id: medicalFiles.id,
                  dentalAngle: medicalFiles.dentalAngle,
                })
                .from(medicalFiles)
                .where(
                  and(
                    eq(medicalFiles.id, request.body.attachedMedicalFileId),
                    eq(medicalFiles.patientId, matchRow.patientId),
                    isNull(medicalFiles.deletedAt),
                  ),
                )
                .limit(1);

              if (!fileRow) {
                throw new NotFoundError(
                  "Attached medical file not found in patient vault",
                );
              }
              attachedMedicalFileId = fileRow.id;
              attachedDentalAngle = fileRow.dentalAngle;

              // When the patient explicitly sends a photo inside this clinic match chat,
              // ensure MEDICAL_FILE_ACCESS consent for this clinic is recorded.
              if (actor.role === "PATIENT") {
                const [existingConsent] = await tx
                  .select({ id: patientConsents.id })
                  .from(patientConsents)
                  .where(
                    and(
                      eq(patientConsents.patientId, matchRow.patientId),
                      eq(patientConsents.clinicId, matchRow.clinicId),
                      eq(patientConsents.purpose, "MEDICAL_FILE_ACCESS"),
                      isNull(patientConsents.revokedAt),
                    ),
                  )
                  .limit(1);

                if (!existingConsent) {
                  await tx.insert(patientConsents).values({
                    patientId: matchRow.patientId,
                    clinicId: matchRow.clinicId,
                    purpose: "MEDICAL_FILE_ACCESS",
                    ipHash: computeBlindIndex(
                      request.ip,
                      env.SYC_BLIND_INDEX_PEPPER_HEX,
                    ),
                    userAgentHash: computeBlindIndex(
                      request.headers["user-agent"] ?? "unknown",
                      env.SYC_BLIND_INDEX_PEPPER_HEX,
                    ),
                  });
                }
              }
            }

            const encrypted = await deps.envelopeCrypto.encryptPatientMessage(
              tx,
              matchRow.patientId,
              matchRow.id,
              request.body.body,
            );

            const [inserted] = await tx
              .insert(messages)
              .values({
                matchId: matchRow.id,
                patientId: matchRow.patientId,
                clinicId: matchRow.clinicId,
                senderUserId: actor.userId,
                senderRole: actor.role,
                ciphertext: encrypted.ciphertext,
                iv: encrypted.iv,
                authTag: encrypted.authTag,
                keyVersion: encrypted.keyVersion,
                attachedMedicalFileId,
              })
              .returning();

            return {
              message: inserted!,
              attachedDentalAngle,
              patientId: matchRow.patientId,
              clinicId: matchRow.clinicId,
            };
          },
        );

        // Resolve participant userIds for SSE PubSub notification
        const targets = await withDbContext(
          {
            userId: "00000000-0000-0000-0000-000000000000",
            role: "PLATFORM_ADMIN",
          },
          async (tx) => {
            const [pat] = await tx
              .select({ userId: patientProfiles.userId })
              .from(patientProfiles)
              .where(eq(patientProfiles.id, result.patientId))
              .limit(1);

            const guides = await tx
              .select({ userId: patientGuides.userId })
              .from(guideAssignments)
              .innerJoin(
                patientGuides,
                eq(guideAssignments.guideId, patientGuides.id),
              )
              .where(eq(guideAssignments.patientId, result.patientId));

            return {
              userIds: [
                ...(pat ? [pat.userId] : []),
                ...guides.map((g) => g.userId),
              ],
              clinicIds: [result.clinicId],
            };
          },
        );

        await publishRealtimeEvent({
          userIds: targets.userIds,
          clinicIds: targets.clinicIds,
          type: "MESSAGE_RECEIVED",
          resourceId: result.message.id,
          summary: {
            matchId: result.message.matchId,
            senderRole: actor.role,
          },
        });

        return reply.code(201).send({
          id: result.message.id,
          matchId: result.message.matchId,
          senderRole: result.message.senderRole,
          body: request.body.body,
          attachedMedicalFileId: result.message.attachedMedicalFileId ?? null,
          attachedDentalAngle: result.attachedDentalAngle,
          createdAt: result.message.createdAt.toISOString(),
        });
      },
    );

    // GET /api/v1/matches/:matchId/messages
    app.get(
      "/:matchId/messages",
      {
        preHandler: participantAuth,
        schema: {
          tags: ["Messaging (E2E Encrypted)"],
          summary: "List and decrypt messages for an authorized match (RLS)",
          params: z.object({ matchId: z.string().uuid() }),
          response: {
            200: z.object({ items: z.array(DecryptedMessageSchema) }),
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
            const [matchRow] = await tx
              .select()
              .from(matches)
              .where(eq(matches.id, request.params.matchId))
              .limit(1);

            if (!matchRow) {
              throw new NotFoundError(
                "Match not found or not accessible to your role",
              );
            }

            const rows = await tx
              .select()
              .from(messages)
              .where(eq(messages.matchId, matchRow.id))
              .orderBy(asc(messages.createdAt));

            const fileIds = Array.from(
              new Set(
                rows
                  .map((r) => r.attachedMedicalFileId)
                  .filter((id): id is string => Boolean(id)),
              ),
            );
            const angleByFileId = new Map<string, DentalAngle>();
            if (fileIds.length > 0) {
              const fileRows = await tx
                .select({
                  id: medicalFiles.id,
                  dentalAngle: medicalFiles.dentalAngle,
                })
                .from(medicalFiles)
                .where(inArray(medicalFiles.id, fileIds));
              for (const f of fileRows) {
                angleByFileId.set(f.id, f.dentalAngle);
              }
            }

            const decrypted = [];
            for (const row of rows) {
              try {
                const body = await deps.envelopeCrypto.decryptPatientMessage(
                  tx,
                  row.patientId,
                  row.matchId,
                  {
                    ciphertext: row.ciphertext,
                    iv: row.iv,
                    authTag: row.authTag,
                  },
                );
                decrypted.push({
                  id: row.id,
                  matchId: row.matchId,
                  senderRole: row.senderRole,
                  body,
                  attachedMedicalFileId: row.attachedMedicalFileId ?? null,
                  attachedDentalAngle: row.attachedMedicalFileId
                    ? (angleByFileId.get(row.attachedMedicalFileId) ?? null)
                    : null,
                  createdAt: row.createdAt.toISOString(),
                });
              } catch (err) {
                if (err instanceof PatientDataShreddedError) {
                  throw new NotFoundError("Conversation erased via GDPR");
                }
                throw err;
              }
            }

            return decrypted;
          },
        );

        return { items };
      },
    );
  };
}
