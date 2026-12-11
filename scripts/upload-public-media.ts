import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import {
  CreateBucketCommand,
  HeadBucketCommand,
  PutBucketPolicyCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

const CONTENT_TYPES: Record<string, string> = {
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".json": "application/json; charset=utf-8",
};

function requireEnv(name: string): string {
  const val = process.env[name]?.trim();
  if (!val) throw new Error(`Missing required environment variable: ${name}`);
  return val;
}

async function ensureBucket(
  s3: S3Client,
  bucket: string,
  makePublicRead: boolean,
): Promise<void> {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket: bucket }));
    console.log(`[upload-public-media] Created bucket: ${bucket}`);
  }

  if (makePublicRead) {
    const policy = {
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Principal: { AWS: ["*"] },
          Action: ["s3:GetObject"],
          Resource: [`arn:aws:s3:::${bucket}/*`],
        },
      ],
    };
    try {
      await s3.send(
        new PutBucketPolicyCommand({
          Bucket: bucket,
          Policy: JSON.stringify(policy),
        }),
      );
      console.log(`[upload-public-media] Applied public-read policy on: ${bucket}`);
    } catch (err) {
      console.warn(
        `[upload-public-media] PutBucketPolicy skipped/unsupported on ${bucket}:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}

async function main() {
  const endpoint = requireEnv("S3_ENDPOINT");
  const accessKeyId = requireEnv("S3_ACCESS_KEY");
  const secretAccessKey = requireEnv("S3_SECRET_KEY");
  const region = process.env.S3_REGION?.trim() || "eu-central-1";
  const publicBucket = process.env.S3_PUBLIC_BUCKET?.trim() || "syc-public-media";
  const medicalBucket = process.env.S3_MEDICAL_BUCKET?.trim() || "syc-medical-vault";

  const s3 = new S3Client({
    endpoint,
    region,
    forcePathStyle: (process.env.S3_FORCE_PATH_STYLE ?? "true") === "true",
    credentials: { accessKeyId, secretAccessKey },
  });

  await ensureBucket(s3, medicalBucket, false);
  await ensureBucket(s3, publicBucket, true);

  const mediaDir = resolve(process.cwd(), "infra/media-dist");
  const uploads: Array<{ localPath: string; key: string }> = [];

  // 1. Clinic logos -> clinics/logos/<filename>
  const logosDir = join(mediaDir, "clinic-logos");
  for (const file of readdirSync(logosDir)) {
    const full = join(logosDir, file);
    if (statSync(full).isFile()) {
      uploads.push({ localPath: full, key: `clinics/logos/${file}` });
    }
  }

  // 2. Brand videos & posters -> brand/<filename>
  for (const file of readdirSync(mediaDir)) {
    const full = join(mediaDir, file);
    if (statSync(full).isFile() && file !== "manifest.json") {
      uploads.push({ localPath: full, key: `brand/${file}` });
    }
  }

  for (const item of uploads) {
    const body = readFileSync(item.localPath);
    const contentType =
      CONTENT_TYPES[extname(item.localPath).toLowerCase()] ??
      "application/octet-stream";

    await s3.send(
      new PutObjectCommand({
        Bucket: publicBucket,
        Key: item.key,
        Body: body,
        ContentType: contentType,
        CacheControl: "public, max-age=31536000, immutable",
      }),
    );
    console.log(`[upload-public-media] Uploaded s3://${publicBucket}/${item.key} (${body.length} bytes)`);
  }

  console.log(`[upload-public-media] Completed: ${uploads.length} public objects synced.`);
}

main().catch((err) => {
  console.error("[upload-public-media] Failed:", err);
  process.exit(1);
});
