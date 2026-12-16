import { z } from "zod";
import {
  CONCIERGE_FOLLOW_UP_ACTIONS,
  LOGO_SURFACE_TONES,
  TREATMENT_INTENTS,
} from "@syc/shared-types";

export const ExtractedCriteriaSchema = z.object({
  treatmentIntent: z.enum(TREATMENT_INTENTS).nullable().default(null),
  treatmentQuery: z.string().max(120).nullable().default(null),
  budgetMaxEur: z.number().int().min(500).max(50000).nullable().default(null),
  maxStayDays: z.number().int().min(1).max(30).nullable().default(null),
  preferredLanguage: z
    .enum(["en", "fr", "de", "tr", "ar", "es", "nl"])
    .nullable()
    .default(null),
  priorities: z.array(z.string().max(40)).max(6).default([]),
  anxietySensitive: z.boolean().default(false),
  isUnsure: z.boolean().default(false),
  followUpAction: z.enum(CONCIERGE_FOLLOW_UP_ACTIONS).default("DISCOVER"),
});

export type ExtractedCriteria = z.infer<typeof ExtractedCriteriaSchema>;

export const ConciergeCriterionPillSchema = z.object({
  key: z.enum([
    "treatmentIntent",
    "treatmentQuery",
    "budgetMaxEur",
    "maxStayDays",
    "preferredLanguage",
    "anxietySensitive",
    "remoteAftercare",
  ]),
  label: z.string(),
  value: z.string(),
});

export type ConciergeCriterionPill = z.infer<typeof ConciergeCriterionPillSchema>;

export const ConciergeClinicCardSchema = z.object({
  clinicId: z.string().uuid(),
  matchId: z.string().uuid().nullable(),
  matchState: z
    .enum([
      "DISCOVERED",
      "SAVED",
      "PASSED",
      "MATCHED",
      "OFFER_SENT",
      "CONSULTATION_BOOKED",
      "ARCHIVED",
    ])
    .nullable(),
  clinicSlug: z.string(),
  clinicName: z.string(),
  city: z.string(),
  district: z.string(),
  logoUrl: z.string().nullable(),
  logoSurfaceTone: z.enum(LOGO_SURFACE_TONES),
  suitabilityScore: z.number().int().min(0).max(100),
  visibilityBoostApplied: z.boolean(),
  isFeaturedPartner: z.boolean(),
  languagesSpoken: z.array(z.string()),
  aftercarePolicy: z.string(),
  accreditations: z.array(z.string()),
  highlights: z.array(z.string()),
  fitReasons: z.array(z.object({ code: z.string(), label: z.string() })),
  pricingLocked: z.boolean(),
  indicativeRange: z
    .object({
      treatmentName: z.string(),
      pricingLocked: z.boolean(),
      priceMinEur: z.number().int().optional(),
      priceMaxEur: z.number().int().optional(),
      stayDaysMin: z.number().int(),
      stayDaysMax: z.number().int(),
      visitsCount: z.number().int(),
      remoteAftercareIncluded: z.boolean(),
      priceConfirmedByClinicDisclaimer: z.string(),
    })
    .nullable(),
});

export type ConciergeClinicCard = z.infer<typeof ConciergeClinicCardSchema>;

export const ConciergeMessageRequestSchema = z.object({
  message: z.string().min(1).max(1500),
  locale: z.enum(["en", "fr"]).optional(),
  resetThread: z.boolean().optional().default(false),
});

export const ConciergeCriteriaUpdateSchema = z.object({
  criteria: ExtractedCriteriaSchema.partial(),
  removeKey: ConciergeCriterionPillSchema.shape.key.optional(),
  locale: z.enum(["en", "fr"]).optional(),
});

export const ConciergeTurnItemSchema = z.object({
  id: z.string().uuid(),
  role: z.enum(["PATIENT", "CONCIERGE"]),
  content: z.string(),
  handoffToGuide: z.boolean(),
  createdAt: z.string(),
});

export const ConciergeResponseSchema = z.object({
  threadId: z.string().uuid().nullable(),
  reply: z.string(),
  extractedCriteria: ExtractedCriteriaSchema,
  criteriaPills: z.array(ConciergeCriterionPillSchema),
  recommendedClinics: z.array(ConciergeClinicCardSchema),
  suggestedFollowUps: z.array(z.string()),
  handoffToGuide: z.boolean(),
  turns: z.array(ConciergeTurnItemSchema).optional(),
});

export type ConciergeResponsePayload = z.infer<typeof ConciergeResponseSchema>;
