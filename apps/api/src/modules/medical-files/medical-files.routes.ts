import { createHash, randomUUID } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { withDbContext } from "../../db/client.js";
import {
  clinics,
  medicalFiles,
  patientConsents,
  patientProfiles,
} from "../../db/schema.js";
import {
  ForbiddenError,
  NotFoundError,
  UnprocessableEntityError,
} from "../../security/errors.js";
import type { createAuthGuards } from "../../security/http-guards.js";
import type { MalwareScanner } from "../../security/scanner/malware-scanner.js";
import type { StorageProvider } from "../../storage/storage-provider.js";
import { writeAuditLog } from "../audit/audit.service.js";
import {
  MAX_MEDICAL_UPLOAD_BYTES,
  sanitizeMedicalFileBuffer,
} from "./image-sanitizer.js";

import { DENTAL_ANGLES, type DentalAngle } from "@syc/shared-types";

const PRESIGNED_GET_TTL_SECONDS = 60;

const DentalAngleSchema = z.enum(DENTAL_ANGLES);

const MedicalFileSummarySchema = z.object({
  id: z.string().uuid(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  sha256: z.string(),
  scanStatus: z.enum(["PENDING", "CLEAN", "QUARANTINED"]),
  dentalAngle: DentalAngleSchema,
  sharedWithConsultant: z.boolean(),
  createdAt: z.string(),
});

export function createPatientMedicalFilesRoutes(deps: {
  guards: ReturnType<typeof createAuthGuards>;
  storage: StorageProvider;
  scanner: MalwareScanner;
}): FastifyPluginAsyncZod {
  return async (app) => {
    const patientOnly = [
      deps.guards.requireAuth,
      deps.guards.requireRoles(["PATIENT"]),
    ];

    // POST /api/v1/patients/me/medical-files (multipart upload -> sanitize -> MinIO/S3 private vault)
    app.post(
      "/me/medical-files",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Medical Vault"],
          summary:
            "Upload, sanitize (strip EXIF / PDF JS check), scan, and store confidential medical file (optional 6-angle dentalAngle)",
          querystring: z.object({
            dentalAngle: DentalAngleSchema.optional(),
            shareWithConsultant: z
              .enum(["true", "false"])
              .optional()
              .transform((v) => v === "true"),
          }),
          response: { 201: MedicalFileSummarySchema },
        },
      },
      async (request, reply) => {
        const actor = request.actor!;
        const filePart = await request.file({
          limits: {
            fileSize: MAX_MEDICAL_UPLOAD_BYTES,
            files: 1,
          },
        });

        if (!filePart) {
          throw new UnprocessableEntityError(
            "Missing multipart file field",
            "MISSING_FILE",
          );
        }

        // Resolve optional dentalAngle & shareWithConsultant from querystring or multipart fields
        const fields = filePart.fields as
          | Record<string, { value?: string } | Array<{ value?: string }>>
          | undefined;
        const fieldAngleRaw =
          fields?.dentalAngle && !Array.isArray(fields.dentalAngle)
            ? fields.dentalAngle.value
            : undefined;
        const fieldShareRaw =
          fields?.shareWithConsultant &&
          !Array.isArray(fields.shareWithConsultant)
            ? fields.shareWithConsultant.value
            : undefined;

        const parsedAngle = DentalAngleSchema.safeParse(
          request.query.dentalAngle ?? fieldAngleRaw ?? "GENERAL",
        );
        const dentalAngle: DentalAngle = parsedAngle.success
          ? parsedAngle.data
          : "GENERAL";
        const sharedWithConsultant =
          request.query.shareWithConsultant === true ||
          fieldShareRaw === "true";

        const rawBuffer = await filePart.toBuffer();

        let sanitized;
        try {
          sanitized = await sanitizeMedicalFileBuffer(rawBuffer);
        } catch (err) {
          await withDbContext(
            { userId: actor.userId, role: "PATIENT" },
            async (tx) => {
              await writeAuditLog(tx, {
                actorUserId: actor.userId,
                actorRole: "PATIENT",
                action: "MEDICAL_FILE_REJECTED",
                resourceType: "medical_file",
                metadata: {
                  reason: err instanceof Error ? err.message : "rejected",
                },
              });
            },
          );
          throw err;
        }

        if (sanitized.mimeType !== "application/pdf") {
          const scanResult = await deps.scanner.scanBuffer(
            sanitized.cleanBuffer,
            sanitized.mimeType === "image/webp"
              ? "image/webp"
              : sanitized.mimeType,
          );
          // Note: LocalSafeScanner supports JPEG/PNG/PDF; WebP already pixel-decoded & re-encoded by sharp
          if (
            sanitized.mimeType !== "image/webp" &&
            !scanResult.clean
          ) {
            throw new UnprocessableEntityError(
              scanResult.reason ?? "Malware scanner rejected file",
              "SCAN_REJECTED",
            );
          }
        } else {
          const scanResult = await deps.scanner.scanBuffer(
            sanitized.cleanBuffer,
            "application/pdf",
          );
          if (!scanResult.clean) {
            throw new UnprocessableEntityError(
              scanResult.reason ?? "Malware scanner rejected PDF",
              "SCAN_REJECTED",
            );
          }
        }

        const sha256 = createHash("sha256")
          .update(sanitized.cleanBuffer)
          .digest("hex");

        const record = await withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const [profile] = await tx
              .select({ id: patientProfiles.id })
              .from(patientProfiles)
              .where(eq(patientProfiles.userId, actor.userId))
              .limit(1);

            if (!profile) {
              throw new NotFoundError("Patient profile not found");
            }

            const fileId = randomUUID();
            const objectKey = `patients/${profile.id}/${fileId}.${sanitized.ext}`;

            await deps.storage.putObject({
              bucketKind: "medical",
              objectKey,
              body: sanitized.cleanBuffer,
              contentType: sanitized.mimeType,
            });

            const [inserted] = await tx
              .insert(medicalFiles)
              .values({
                id: fileId,
                patientId: profile.id,
                bucketName: "syc-medical-vault",
                objectKey,
                sha256,
                mimeType: sanitized.mimeType,
                sizeBytes: sanitized.cleanBuffer.length,
                scanStatus: "CLEAN",
                dentalAngle,
                sharedWithConsultant,
              })
              .returning();

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PATIENT",
              action: "MEDICAL_FILE_UPLOADED",
              resourceType: "medical_file",
              resourceId: inserted!.id,
              metadata: {
                mimeType: sanitized.mimeType,
                sizeBytes: sanitized.cleanBuffer.length,
                dentalAngle,
                sharedWithConsultant,
              },
            });

            return inserted!;
          },
        );

        return reply.code(201).send({
          id: record.id,
          mimeType: record.mimeType,
          sizeBytes: record.sizeBytes,
          sha256: record.sha256,
          scanStatus: record.scanStatus,
          dentalAngle: record.dentalAngle,
          sharedWithConsultant: record.sharedWithConsultant,
          createdAt: record.createdAt.toISOString(),
        });
      },
    );

    // PATCH /api/v1/patients/me/medical-files/:fileId/consultant-share
    app.patch(
      "/me/medical-files/:fileId/consultant-share",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Medical Vault"],
          summary:
            "Explicitly share or revoke consultant access to a patient medical file",
          params: z.object({ fileId: z.string().uuid() }),
          body: z.object({ shared: z.boolean() }),
          response: { 200: MedicalFileSummarySchema },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const updated = await withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const [row] = await tx
              .update(medicalFiles)
              .set({ sharedWithConsultant: request.body.shared })
              .where(
                and(
                  eq(medicalFiles.id, request.params.fileId),
                  isNull(medicalFiles.deletedAt),
                ),
              )
              .returning();
            if (!row) {
              throw new NotFoundError("Medical file not found");
            }
            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PATIENT",
              action: request.body.shared
                ? "CONSULTANT_FILE_SHARED"
                : "CONSULTANT_FILE_UNSHARED",
              resourceType: "medical_file",
              resourceId: row.id,
              metadata: { dentalAngle: row.dentalAngle },
            });
            return row;
          },
        );
        return {
          id: updated.id,
          mimeType: updated.mimeType,
          sizeBytes: updated.sizeBytes,
          sha256: updated.sha256,
          scanStatus: updated.scanStatus,
          dentalAngle: updated.dentalAngle,
          sharedWithConsultant: updated.sharedWithConsultant,
          createdAt: updated.createdAt.toISOString(),
        };
      },
    );

    // GET /api/v1/patients/me/medical-files
    app.get(
      "/me/medical-files",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Medical Vault"],
          summary: "List own uploaded medical files",
          response: {
            200: z.object({ items: z.array(MedicalFileSummarySchema) }),
          },
        },
      },
      async (request) => {
        const actor = request.actor!;
        const items = await withDbContext(
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const rows = await tx
              .select()
              .from(medicalFiles)
              .where(isNull(medicalFiles.deletedAt))
              .orderBy(desc(medicalFiles.createdAt));

            return rows.map((r) => ({
              id: r.id,
              mimeType: r.mimeType,
              sizeBytes: r.sizeBytes,
              sha256: r.sha256,
              scanStatus: r.scanStatus,
              dentalAngle: r.dentalAngle,
              sharedWithConsultant: r.sharedWithConsultant,
              createdAt: r.createdAt.toISOString(),
            }));
          },
        );
        return { items };
      },
    );

    // GET /api/v1/patients/me/medical-files/:fileId/download-url
    app.get(
      "/me/medical-files/:fileId/download-url",
      {
        preHandler: patientOnly,
        schema: {
          tags: ["Medical Vault"],
          summary: "Get 60s pre-signed download URL for own medical file",
          params: z.object({ fileId: z.string().uuid() }),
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
          { userId: actor.userId, role: "PATIENT" },
          async (tx) => {
            const [file] = await tx
              .select()
              .from(medicalFiles)
              .where(
                and(
                  eq(medicalFiles.id, request.params.fileId),
                  isNull(medicalFiles.deletedAt),
                ),
              )
              .limit(1);

            if (!file) {
              throw new NotFoundError("Medical file not found");
            }

            const url = await deps.storage.createPresignedDownloadUrl({
              bucketKind: "medical",
              objectKey: file.objectKey,
              expiresInSeconds: PRESIGNED_GET_TTL_SECONDS,
            });

            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: "PATIENT",
              action: "MEDICAL_FILE_ACCESSED",
              resourceType: "medical_file",
              resourceId: file.id,
            });

            return {
              url,
              expiresInSeconds: PRESIGNED_GET_TTL_SECONDS,
            };
          },
        );
      },
    );
  };
}

export function createClinicMedicalFilesRoutes(deps: {
  guards: ReturnType<typeof createAuthGuards>;
  storage: StorageProvider;
}): FastifyPluginAsyncZod {
  return async (app) => {
    const clinicAuth = [
      deps.guards.requireAuth,
      deps.guards.requireMfaForPrivilegedRoles,
      deps.guards.requireRoles(["CLINIC_ADMIN", "CLINIC_STAFF"]),
    ];

    // GET /api/v1/clinic-portal/patients/:patientId/medical-files/:fileId/download-url
    app.get(
      "/patients/:patientId/medical-files/:fileId/download-url",
      {
        preHandler: clinicAuth,
        schema: {
          tags: ["Medical Vault (Clinic Portal)"],
          summary:
            "Issue 60s pre-signed URL for consented patient medical file (RLS + explicit consent + audit log)",
          params: z.object({
            patientId: z.string().uuid(),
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
          {
            userId: actor.userId,
            role: actor.role,
            clinicId: actor.clinicId,
          },
          async (tx) => {
            // 1. Explicit consent verification (in addition to RLS on medical_files)
            const consents = await tx
              .select()
              .from(patientConsents)
              .where(
                and(
                  eq(patientConsents.patientId, request.params.patientId),
                  eq(patientConsents.clinicId, actor.clinicId!),
                  isNull(patientConsents.revokedAt),
                ),
              );

            const hasFileConsent = consents.some(
              (c) => c.purpose === "MEDICAL_FILE_ACCESS",
            );
            if (!hasFileConsent) {
              throw new ForbiddenError(
                "Active patient MEDICAL_FILE_ACCESS consent required",
                "CONSENT_REQUIRED",
              );
            }

            // 2. Check KVKK cross-border transfer consent when clinic is in a different country
            const [patient] = await tx
              .select({ countryCode: patientProfiles.countryCode })
              .from(patientProfiles)
              .where(eq(patientProfiles.id, request.params.patientId))
              .limit(1);

            const [clinic] = await tx
              .select({ countryCode: clinics.countryCode })
              .from(clinics)
              .where(eq(clinics.id, actor.clinicId!))
              .limit(1);

            if (
              patient &&
              clinic &&
              patient.countryCode !== clinic.countryCode
            ) {
              const hasKvkk = consents.some(
                (c) => c.purpose === "CROSS_BORDER_TRANSFER_KVKK",
              );
              if (!hasKvkk) {
                throw new ForbiddenError(
                  "Cross-border KVKK consent required for international file transfer",
                  "KVKK_CONSENT_REQUIRED",
                );
              }
            }

            // 3. Fetch medical file via RLS
            const [file] = await tx
              .select()
              .from(medicalFiles)
              .where(
                and(
                  eq(medicalFiles.id, request.params.fileId),
                  eq(medicalFiles.patientId, request.params.patientId),
                  isNull(medicalFiles.deletedAt),
                ),
              )
              .limit(1);

            if (!file || file.scanStatus !== "CLEAN") {
              throw new NotFoundError("Medical file not accessible");
            }

            const url = await deps.storage.createPresignedDownloadUrl({
              bucketKind: "medical",
              objectKey: file.objectKey,
              expiresInSeconds: PRESIGNED_GET_TTL_SECONDS,
            });

            // 4. Mandatory immutable audit log entry
            await writeAuditLog(tx, {
              actorUserId: actor.userId,
              actorRole: actor.role,
              action: "MEDICAL_FILE_ACCESSED",
              resourceType: "medical_file",
              resourceId: file.id,
              clinicId: actor.clinicId!,
              metadata: {
                patientId: request.params.patientId,
              },
            });

            return {
              url,
              expiresInSeconds: PRESIGNED_GET_TTL_SECONDS,
            };
          },
        );
      },
    );
  };
}
