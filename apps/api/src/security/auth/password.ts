import * as nodeCrypto from "node:crypto";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

type Argon2Fn = (
  algorithm: "argon2id" | "argon2d" | "argon2i",
  options: {
    message: string | Buffer;
    nonce: Buffer;
    parallelism: number;
    tagLength: number;
    memory: number;
    passes: number;
  },
  cb: (err: Error | null, derivedKey: Buffer) => void,
) => void;

const argon2Native = (nodeCrypto as unknown as { argon2: Argon2Fn }).argon2;
const argon2Async = promisify(argon2Native);

// OWASP Argon2id parameters: 64 MiB memory, 3 iterations, 1 parallelism, 32-byte tag
const ARGON2_MEMORY_KIB = 65536;
const ARGON2_PASSES = 3;
const ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LENGTH = 32;

export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(16);
  const tag = await argon2Async("argon2id", {
    message: password,
    nonce,
    memory: ARGON2_MEMORY_KIB,
    passes: ARGON2_PASSES,
    parallelism: ARGON2_PARALLELISM,
    tagLength: ARGON2_TAG_LENGTH,
  });
  return [
    "$argon2id$v=19",
    `m=${ARGON2_MEMORY_KIB},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}`,
    nonce.toString("base64"),
    tag.toString("base64"),
  ].join("$");
}

export async function verifyPassword(
  password: string,
  encodedHash: string,
): Promise<boolean> {
  const parts = encodedHash.split("$");
  // Expected: ["", "argon2id", "v=19", "m=...,t=...,p=...", "<salt>", "<hash>"]
  if (parts.length !== 6 || parts[1] !== "argon2id") {
    return false;
  }
  const paramStr = parts[3] ?? "";
  const saltB64 = parts[4] ?? "";
  const hashB64 = parts[5] ?? "";

  const params = Object.fromEntries(
    paramStr.split(",").map((kv) => {
      const [k, v] = kv.split("=");
      return [k, Number(v)];
    }),
  );

  const memory = params.m ?? ARGON2_MEMORY_KIB;
  const passes = params.t ?? ARGON2_PASSES;
  const parallelism = params.p ?? ARGON2_PARALLELISM;
  const expectedTag = Buffer.from(hashB64, "base64");
  const nonce = Buffer.from(saltB64, "base64");

  if (expectedTag.length === 0 || nonce.length === 0) {
    return false;
  }

  const derived = await argon2Async("argon2id", {
    message: password,
    nonce,
    memory,
    passes,
    parallelism,
    tagLength: expectedTag.length,
  });

  if (derived.length !== expectedTag.length) {
    return false;
  }
  return timingSafeEqual(derived, expectedTag);
}

// Precomputed dummy Argon2id hash to equalize login response timing on unknown emails
const DUMMY_PASSWORD_HASH = await hashPassword("syc-dummy-anti-enum-password-2026");

export async function verifyDummyPassword(password: string): Promise<void> {
  await verifyPassword(password, DUMMY_PASSWORD_HASH);
}
