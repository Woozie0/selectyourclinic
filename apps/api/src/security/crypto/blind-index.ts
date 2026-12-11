import { createHmac } from "node:crypto";

/**
 * Computes a deterministic, non-reversible HMAC-SHA256 blind index
 * for exact lookups (email, phone) without storing searchable plaintext.
 */
export function computeBlindIndex(value: string, pepperHex: string): string {
  if (!/^[0-9a-fA-F]{64}$/.test(pepperHex)) {
    throw new Error("Blind index pepper must be a 64-char hex key");
  }
  const normalized = value.trim().toLowerCase();
  return createHmac("sha256", Buffer.from(pepperHex, "hex"))
    .update(normalized, "utf8")
    .digest("hex");
}
