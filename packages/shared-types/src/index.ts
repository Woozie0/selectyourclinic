export const USER_ROLES = [
  "PATIENT",
  "CLINIC_ADMIN",
  "CLINIC_STAFF",
  "PATIENT_GUIDE",
  "PLATFORM_ADMIN",
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const CLINIC_VERIFICATION_STATUSES = [
  "PENDING",
  "VERIFIED",
  "SUSPENDED",
] as const;

export type ClinicVerificationStatus =
  (typeof CLINIC_VERIFICATION_STATUSES)[number];

export const MATCH_STATES = [
  "DISCOVERED",
  "SAVED",
  "PASSED",
  "MATCHED",
  "OFFER_SENT",
  "CONSULTATION_BOOKED",
  "ARCHIVED",
] as const;

export type MatchState = (typeof MATCH_STATES)[number];

export const CONSENT_PURPOSES = [
  "MEDICAL_FILE_ACCESS",
  "CROSS_BORDER_TRANSFER_KVKK",
  "DIRECT_MESSAGING",
] as const;

export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

export const SCAN_STATUSES = ["PENDING", "CLEAN", "QUARANTINED"] as const;

export type ScanStatus = (typeof SCAN_STATUSES)[number];

export const DENTAL_ANGLES = [
  "FRONT_SMILE",
  "FRONT_BITE",
  "UPPER_ARCH",
  "LOWER_ARCH",
  "LEFT_SIDE",
  "RIGHT_SIDE",
  "GENERAL",
] as const;

export type DentalAngle = (typeof DENTAL_ANGLES)[number];

export const B2B_TIERS = ["VERIFIED", "GROWTH", "PRIORITY"] as const;

export type B2BTier = (typeof B2B_TIERS)[number];

export const CREDIT_REASONS = [
  "SUBSCRIPTION_GRANT",
  "PACK_PURCHASE",
  "LEAD_UNLOCK",
  "ADMIN_ADJUSTMENT",
  "REFUND",
] as const;

export type CreditReason = (typeof CREDIT_REASONS)[number];

export const GUIDE_CHANNELS = ["IN_APP", "CALL", "WHATSAPP", "PORTAL_CHAT"] as const;

export type GuideChannel = (typeof GUIDE_CHANNELS)[number];

export const TREATMENT_INTENTS = [
  "IMPLANTS",
  "VENEERS_CROWNS",
  "FULL_SMILE",
  "NOT_SURE_YET",
  "OTHER",
] as const;

export type TreatmentIntent = (typeof TREATMENT_INTENTS)[number];

export const LOGO_SURFACE_TONES = ["LIGHT", "DARK"] as const;

export type LogoSurfaceTone = (typeof LOGO_SURFACE_TONES)[number];

export const CONCIERGE_FOLLOW_UP_ACTIONS = [
  "DISCOVER",
  "COMPARE",
  "EXPLAIN_CLINIC",
  "HANDOFF_GUIDE",
] as const;

export type ConciergeFollowUpAction =
  (typeof CONCIERGE_FOLLOW_UP_ACTIONS)[number];

export interface ExtractedConciergeCriteria {
  treatmentIntent: TreatmentIntent | null;
  treatmentQuery: string | null;
  budgetMaxEur: number | null;
  maxStayDays: number | null;
  preferredLanguage: string | null;
  priorities: string[];
  anxietySensitive: boolean;
  isUnsure: boolean;
  followUpAction: ConciergeFollowUpAction;
}

export const PRICING_UNLOCKED_MATCH_STATES = [
  "MATCHED",
  "OFFER_SENT",
  "CONSULTATION_BOOKED",
] as const;

export type PricingUnlockedMatchState =
  (typeof PRICING_UNLOCKED_MATCH_STATES)[number];

export function isMatchStatePricingUnlocked(
  state: MatchState | null | undefined,
): boolean {
  return (
    state === "MATCHED" ||
    state === "OFFER_SENT" ||
    state === "CONSULTATION_BOOKED"
  );
}

export interface DbActorContext {
  userId: string;
  role: UserRole;
  clinicId?: string | null;
}
