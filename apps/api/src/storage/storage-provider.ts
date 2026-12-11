import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { AppEnv } from "../config/env.js";

export type StorageBucketKind = "medical" | "public";

export interface StorageProvider {
  createPresignedUploadUrl(params: {
    bucketKind: StorageBucketKind;
    objectKey: string;
    contentType: string;
    expiresInSeconds: number;
  }): Promise<string>;
  createPresignedDownloadUrl(params: {
    bucketKind: StorageBucketKind;
    objectKey: string;
    expiresInSeconds: number;
  }): Promise<string>;
  putObject(params: {
    bucketKind: StorageBucketKind;
    objectKey: string;
    body: Buffer;
    contentType: string;
  }): Promise<void>;
  deleteObject(params: {
    bucketKind: StorageBucketKind;
    objectKey: string;
  }): Promise<void>;
}

/**
 * S3-compatible provider backed by MinIO in local 0 EUR dev
 * and AWS S3 / Cloudflare R2 in production without code changes.
 */
export class S3CompatibleStorageProvider implements StorageProvider {
  private readonly client: S3Client;
  private readonly medicalBucket: string;
  private readonly publicBucket: string;

  constructor(env: AppEnv) {
    this.medicalBucket = env.S3_MEDICAL_BUCKET;
    this.publicBucket = env.S3_PUBLIC_BUCKET;
    this.client = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY,
        secretAccessKey: env.S3_SECRET_KEY,
      },
    });
  }

  private resolveBucket(kind: StorageBucketKind): string {
    return kind === "medical" ? this.medicalBucket : this.publicBucket;
  }

  async createPresignedUploadUrl(params: {
    bucketKind: StorageBucketKind;
    objectKey: string;
    contentType: string;
    expiresInSeconds: number;
  }): Promise<string> {
    const command = new PutObjectCommand({
      Bucket: this.resolveBucket(params.bucketKind),
      Key: params.objectKey,
      ContentType: params.contentType,
    });
    return getSignedUrl(this.client, command, {
      expiresIn: params.expiresInSeconds,
    });
  }

  async createPresignedDownloadUrl(params: {
    bucketKind: StorageBucketKind;
    objectKey: string;
    expiresInSeconds: number;
  }): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.resolveBucket(params.bucketKind),
      Key: params.objectKey,
      ResponseContentDisposition: "attachment",
    });
    return getSignedUrl(this.client, command, {
      expiresIn: params.expiresInSeconds,
    });
  }

  async putObject(params: {
    bucketKind: StorageBucketKind;
    objectKey: string;
    body: Buffer;
    contentType: string;
  }): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.resolveBucket(params.bucketKind),
        Key: params.objectKey,
        Body: params.body,
        ContentType: params.contentType,
      }),
    );
  }

  async deleteObject(params: {
    bucketKind: StorageBucketKind;
    objectKey: string;
  }): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.resolveBucket(params.bucketKind),
        Key: params.objectKey,
      }),
    );
  }
}
