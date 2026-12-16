/**
 * Phone number normalization (ITU-T E.164) & unified login identifier parsing.
 * Accepts common user formatting (spaces, dashes, dots, parentheses, leading 00)
 * and outputs canonical `+<country><national>` E.164 strings (7 to 15 digits).
 */

const E164_REGEX = /^\+[1-9][0-9]{6,14}$/;
const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizePhoneE164(raw: string): string | null {
  const compact = raw.trim().replace(/[\s\-().]/g, "");
  if (!compact) return null;
  const withPlus = compact.startsWith("00") ? `+${compact.slice(2)}` : compact;
  if (!E164_REGEX.test(withPlus)) {
    return null;
  }
  return withPlus;
}

export type ParsedLoginIdentifier =
  | { kind: "email"; normalized: string }
  | { kind: "phone"; normalized: string };

export function parseLoginIdentifier(raw: string): ParsedLoginIdentifier | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.includes("@")) {
    const lower = trimmed.toLowerCase();
    if (lower.length > 254 || !SIMPLE_EMAIL_REGEX.test(lower)) {
      return null;
    }
    return { kind: "email", normalized: lower };
  }

  const e164 = normalizePhoneE164(trimmed);
  if (!e164) return null;
  return { kind: "phone", normalized: e164 };
}
