import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";

export interface WrappedKeyPayload {
  ciphertextB64: string;
  ivB64: string;
  authTagB64: string;
  keyVersion: number;
}

/**
 * Abstraction for Envelope Encryption Key Providers.
 * - Local dev: LocalMasterKeyProvider (node:crypto AES-256-GCM, 0 EUR)
 * - Production: AwsKmsKeyProvider / CloudKmsKeyProvider (drop-in)
 */
export interface KeyProvider {
  readonly currentKeyVersion: number;
  generateDataKey(): Promise<{ plaintextKey: Buffer; wrapped: WrappedKeyPayload }>;
  wrapDataKey(plaintextKey: Buffer, aad?: string): Promise<WrappedKeyPayload>;
  unwrapDataKey(
    wrapped: WrappedKeyPayload,
    aad?: string,
  ): Promise<Buffer>;
}

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12; // 96-bit nonce recommended for GCM
const DEK_BYTES = 32; // 256-bit DEK

export class LocalMasterKeyProvider implements KeyProvider {
  private readonly keysByVersion = new Map<number, Buffer>();
  public readonly currentKeyVersion: number;

  constructor(masterKeyHex: string, keyVersion = 1) {
    if (!/^[0-9a-fA-F]{64}$/.test(masterKeyHex)) {
      throw new Error(
        "LocalMasterKeyProvider requires a 64-char hex (256-bit) master key",
      );
    }
    this.currentKeyVersion = keyVersion;
    this.keysByVersion.set(keyVersion, Buffer.from(masterKeyHex, "hex"));
  }

  async generateDataKey(): Promise<{
    plaintextKey: Buffer;
    wrapped: WrappedKeyPayload;
  }> {
    const plaintextKey = randomBytes(DEK_BYTES);
    const wrapped = await this.wrapDataKey(plaintextKey);
    return { plaintextKey, wrapped };
  }

  async wrapDataKey(
    plaintextKey: Buffer,
    aad = "syc-dek-wrap",
  ): Promise<WrappedKeyPayload> {
    const masterKey = this.keysByVersion.get(this.currentKeyVersion);
    if (!masterKey) {
      throw new Error(`Missing master key for version ${this.currentKeyVersion}`);
    }
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, masterKey, iv);
    cipher.setAAD(Buffer.from(aad, "utf8"));
    const ciphertext = Buffer.concat([
      cipher.update(plaintextKey),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    return {
      ciphertextB64: ciphertext.toString("base64"),
      ivB64: iv.toString("base64"),
      authTagB64: authTag.toString("base64"),
      keyVersion: this.currentKeyVersion,
    };
  }

  async unwrapDataKey(
    wrapped: WrappedKeyPayload,
    aad = "syc-dek-wrap",
  ): Promise<Buffer> {
    const masterKey = this.keysByVersion.get(wrapped.keyVersion);
    if (!masterKey) {
      throw new Error(`Unknown master key version: ${wrapped.keyVersion}`);
    }
    const iv = Buffer.from(wrapped.ivB64, "base64");
    const authTag = Buffer.from(wrapped.authTagB64, "base64");
    const ciphertext = Buffer.from(wrapped.ciphertextB64, "base64");

    const decipher = createDecipheriv(ALGORITHM, masterKey, iv);
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(authTag);

    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  }
}

export function encryptWithDek(
  dek: Buffer,
  plaintext: string,
  aad: string,
): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, dek, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(plaintext, "utf8")),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  // Packed envelope format: v1:<iv_b64>:<tag_b64>:<cipher_b64>
  return [
    "v1",
    iv.toString("base64"),
    authTag.toString("base64"),
    ciphertext.toString("base64"),
  ].join(":");
}

export function decryptWithDek(
  dek: Buffer,
  packedCiphertext: string,
  aad: string,
): string {
  const parts = packedCiphertext.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted field format");
  }
  const [, ivB64, tagB64, cipherB64] = parts as [
    string,
    string,
    string,
    string,
  ];
  const iv = Buffer.from(ivB64, "base64");
  const authTag = Buffer.from(tagB64, "base64");
  const ciphertext = Buffer.from(cipherB64, "base64");

  const decipher = createDecipheriv(ALGORITHM, dek, iv);
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(authTag);

  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
    "utf8",
  );
}
