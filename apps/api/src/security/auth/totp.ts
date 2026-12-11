import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Redis } from "ioredis";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;
const TOTP_REPLAY_TTL_SECONDS = 90;

export function encodeBase32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecretBase32(): string {
  return encodeBase32(randomBytes(20)); // 160-bit RFC 6238 secret
}

export function buildOtpAuthUri(params: {
  secretBase32: string;
  accountEmail: string;
  issuer?: string;
}): string {
  const issuer = params.issuer ?? "SelectYourClinic";
  const label = encodeURIComponent(`${issuer}:${params.accountEmail}`);
  const iss = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${params.secretBase32}&issuer=${iss}&algorithm=SHA1&digits=6&period=30`;
}

export function computeHotp(secretBase32: string, counter: number): string {
  const key = decodeBase32(secretBase32);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);

  const hmac = createHmac("sha1", key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const codeInt =
    (((hmac[offset]! & 0x7f) << 24) |
      ((hmac[offset + 1]! & 0xff) << 16) |
      ((hmac[offset + 2]! & 0xff) << 8) |
      (hmac[offset + 3]! & 0xff)) %
    10 ** TOTP_DIGITS;

  return codeInt.toString().padStart(TOTP_DIGITS, "0");
}

export function generateCurrentTotp(
  secretBase32: string,
  nowMs = Date.now(),
): string {
  const step = Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
  return computeHotp(secretBase32, step);
}

/**
 * Verifies a 6-digit RFC 6238 TOTP code across ±1 30s window
 * and enforces anti-replay in Valkey for 90s so the same code cannot be used twice.
 */
export async function verifyTotpWithReplayGuard(params: {
  valkey: Redis;
  userId: string;
  secretBase32: string;
  code: string;
  nowMs?: number;
}): Promise<boolean> {
  if (!/^\d{6}$/.test(params.code)) {
    return false;
  }

  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const currentStep = Math.floor(nowSec / TOTP_STEP_SECONDS);
  const inputBuf = Buffer.from(params.code, "utf8");

  let matchedStep: number | null = null;
  for (const offset of [-1, 0, 1]) {
    const candidateStep = currentStep + offset;
    const expected = computeHotp(params.secretBase32, candidateStep);
    const expectedBuf = Buffer.from(expected, "utf8");
    if (
      expectedBuf.length === inputBuf.length &&
      timingSafeEqual(expectedBuf, inputBuf)
    ) {
      matchedStep = candidateStep;
      break;
    }
  }

  if (matchedStep === null) {
    return false;
  }

  // Atomic anti-replay check in Valkey (NX + EX 90s)
  const replayKey = `totp:used:${params.userId}:${matchedStep}`;
  const acquired = await params.valkey.set(
    replayKey,
    "1",
    "EX",
    TOTP_REPLAY_TTL_SECONDS,
    "NX",
  );
  return acquired === "OK";
}

export function generateBackupCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = randomBytes(5).toString("hex").toUpperCase();
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5, 10)}`);
  }
  return codes;
}
