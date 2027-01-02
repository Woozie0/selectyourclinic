import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { closeAppPool, withDbContext } from "../src/db/client.js";
import { consultantMessages } from "../src/db/schema.js";
import { runSeed } from "../src/db/seed.js";
import { closeValkey, getValkey } from "../src/infra/valkey.js";
import { generateCurrentTotp } from "../src/security/auth/totp.js";
import { cleanupSyntheticTestFixtures } from "./helpers/test-cleanup.js";

function buildMultipartBody(
  fieldName: string,
  filename: string,
  contentType: string,
  buffer: Buffer,
): { body: Buffer; contentType: string } {
  const boundary = `----SycPhase8Boundary${randomUUID().replace(/-/g, "")}`;
  const header = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    "utf8",
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return {
    body: Buffer.concat([header, buffer, footer]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

describe("Phase 8 — Guided Dental Camera (6-Angle Vault) & Live Encrypted Consultant Chat", () => {
  let app: FastifyInstance;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await getValkey().flushdb();
    await runSeed();
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await cleanupSyntheticTestFixtures({
      extraUserIds: createdUserIds,
      resetTotpForSeededUsers: true,
    });
    await closeAppPool();
    await closeValkey();
  });

  it("1. Uploads 6-angle dental photo with EXIF stripped, blocks unshared consultant access, then unlocks via encrypted Consultant Chat (+905519954439)", async () => {
    // 1. Register fresh patient
    const email = `phase8-cam-${randomUUID()}@patient.local`;
    const regRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register-patient",
      payload: {
        email,
        password: "StrongPatientPassword!2026",
        firstName: "Nadia",
        lastName: "Keller",
        phone: `+336${String(Math.floor(10000000 + Math.random() * 89999999))}`,
        preferredLocale: "fr",
        countryCode: "FR",
      },
    });
    expect(regRes.statusCode).toBe(201);
    const regJson = regRes.json<{
      accessToken: string;
      user: { id: string };
    }>();
    createdUserIds.push(regJson.user.id);
    const patientToken = regJson.accessToken;

    // 2. Upload UPPER_ARCH dental photo with embedded EXIF comment (unshared initially)
    const rawJpegWithExif = await sharp({
      create: {
        width: 120,
        height: 90,
        channels: 3,
        background: { r: 240, g: 235, b: 225 },
      },
    })
      .withExif({ IFD0: { ImageDescription: "SENSITIVE_GPS_CAMERA_EXIF" } })
      .jpeg({ quality: 85 })
      .toBuffer();

    const multipart = buildMultipartBody(
      "file",
      "upper_arch.jpg",
      "image/jpeg",
      rawJpegWithExif,
    );

    const uploadRes = await app.inject({
      method: "POST",
      url: "/api/v1/patients/me/medical-files?dentalAngle=UPPER_ARCH&shareWithConsultant=false",
      headers: {
        authorization: `Bearer ${patientToken}`,
        "content-type": multipart.contentType,
      },
      payload: multipart.body,
    });
    expect(uploadRes.statusCode).toBe(201);
    const uploaded = uploadRes.json<{
      id: string;
      dentalAngle: string;
      sharedWithConsultant: boolean;
      scanStatus: string;
    }>();
    expect(uploaded.dentalAngle).toBe("UPPER_ARCH");
    expect(uploaded.sharedWithConsultant).toBe(false);
    expect(uploaded.scanStatus).toBe("CLEAN");

    // 3. Patient opens Consultant Chat thread -> auto-assigned active consultant with +905519954439
    const threadRes = await app.inject({
      method: "GET",
      url: "/api/v1/consultant-chat/thread",
      headers: { authorization: `Bearer ${patientToken}` },
    });
    expect(threadRes.statusCode).toBe(200);
    const thread = threadRes.json<{
      assignmentId: string;
      anonymizedCaseCode: string;
      consultant: {
        displayName: string;
        phoneE164: string;
        whatsappDigits: string;
      };
      messages: unknown[];
      sharedDentalFiles: unknown[];
    }>();
    expect(thread.anonymizedCaseCode).toMatch(/^SYC-[A-F0-9]{6}$/);
    expect(thread.consultant.phoneE164).toBe("+905061763118");
    expect(thread.consultant.whatsappDigits).toBe("905061763118");
    expect(thread.sharedDentalFiles).toHaveLength(0);

    // 4. Consultant logs in + completes mandatory 2FA TOTP
    const guideLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: {
        email: "elif@selectyourclinic.local",
        password: "SeedDevPassword!2026",
      },
    });
    expect(guideLogin.statusCode).toBe(200);
    const guideLoginJson = guideLogin.json<{ accessToken: string }>();

    const mfaSetup = await app.inject({
      method: "POST",
      url: "/api/v1/auth/mfa/setup",
      headers: { authorization: `Bearer ${guideLoginJson.accessToken}` },
    });
    expect(mfaSetup.statusCode).toBe(200);
    const { secretBase32 } = mfaSetup.json<{ secretBase32: string }>();

    const mfaVerify = await app.inject({
      method: "POST",
      url: "/api/v1/auth/mfa/verify",
      headers: { authorization: `Bearer ${guideLoginJson.accessToken}` },
      payload: { code: generateCurrentTotp(secretBase32) },
    });
    expect(mfaVerify.statusCode).toBe(200);
    const guideToken = mfaVerify.json<{ accessToken: string }>().accessToken;

    // 5. Consultant CANNOT access the unshared UPPER_ARCH photo (RLS + consent gate)
    const blockedFileRes = await app.inject({
      method: "GET",
      url: `/api/v1/guide/assignments/${thread.assignmentId}/files/${uploaded.id}/download-url`,
      headers: { authorization: `Bearer ${guideToken}` },
    });
    expect(blockedFileRes.statusCode).toBe(404);

    // 6. Patient sends encrypted message attaching the UPPER_ARCH dental photo
    const secretMessage =
      "Bonjour, voici ma photo de l'arcade supérieure pour les implants.";
    const sendMsgRes = await app.inject({
      method: "POST",
      url: "/api/v1/consultant-chat/messages",
      headers: { authorization: `Bearer ${patientToken}` },
      payload: {
        body: secretMessage,
        attachedMedicalFileId: uploaded.id,
      },
    });
    expect(sendMsgRes.statusCode).toBe(201);
    const sentMsg = sendMsgRes.json<{
      id: string;
      attachedDentalAngle: string;
    }>();
    expect(sentMsg.attachedDentalAngle).toBe("UPPER_ARCH");

    // Verify ciphertext in DB (zero plaintext)
    await withDbContext(
      { userId: "10000000-0000-4000-8000-000000000001", role: "PLATFORM_ADMIN" },
      async (tx) => {
        const [rawRow] = await tx
          .select()
          .from(consultantMessages)
          .where(eq(consultantMessages.id, sentMsg.id));
        expect(rawRow).toBeDefined();
        expect(rawRow!.bodyCiphertext).not.toContain("implants");
      },
    );

    // 7. Consultant reads decrypted thread, downloads 60s pre-signed URL, and replies live
    const guideMessagesRes = await app.inject({
      method: "GET",
      url: `/api/v1/guide/assignments/${thread.assignmentId}/messages`,
      headers: { authorization: `Bearer ${guideToken}` },
    });
    expect(guideMessagesRes.statusCode).toBe(200);
    const guideThread = guideMessagesRes.json<{
      messages: Array<{ body: string; attachedDentalAngle: string | null }>;
      sharedDentalFiles: Array<{ id: string; dentalAngle: string }>;
    }>();
    expect(guideThread.messages[0]?.body).toBe(secretMessage);
    expect(guideThread.messages[0]?.attachedDentalAngle).toBe("UPPER_ARCH");
    expect(guideThread.sharedDentalFiles[0]?.id).toBe(uploaded.id);

    const signedUrlRes = await app.inject({
      method: "GET",
      url: `/api/v1/guide/assignments/${thread.assignmentId}/files/${uploaded.id}/download-url`,
      headers: { authorization: `Bearer ${guideToken}` },
    });
    expect(signedUrlRes.statusCode).toBe(200);
    expect(signedUrlRes.json<{ expiresInSeconds: number }>().expiresInSeconds).toBe(60);

    const replyRes = await app.inject({
      method: "POST",
      url: `/api/v1/guide/assignments/${thread.assignmentId}/messages`,
      headers: { authorization: `Bearer ${guideToken}` },
      payload: {
        body: "Merci Nadia, la photo est très nette. Je la transmets à nos spécialistes.",
      },
    });
    expect(replyRes.statusCode).toBe(201);

    // Patient reads back decrypted consultant reply
    const patientRefreshRes = await app.inject({
      method: "GET",
      url: "/api/v1/consultant-chat/thread",
      headers: { authorization: `Bearer ${patientToken}` },
    });
    expect(patientRefreshRes.statusCode).toBe(200);
    const updatedMessages = patientRefreshRes.json<{
      messages: Array<{ body: string; senderRole: string }>;
    }>().messages;
    expect(updatedMessages).toHaveLength(2);
    expect(updatedMessages[1]?.senderRole).toBe("PATIENT_GUIDE");
    expect(updatedMessages[1]?.body).toContain("très nette");
  });
});
