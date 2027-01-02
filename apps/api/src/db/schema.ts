import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// =============================================================================
// ENUMS
// =============================================================================

export const userRoleEnum = pgEnum("user_role", [
  "PATIENT",
  "CLINIC_ADMIN",
  "CLINIC_STAFF",
  "PATIENT_GUIDE",
  "PLATFORM_ADMIN",
  "SUPER_ADMIN",
]);

export const pendingAdminActionStatusEnum = pgEnum(
  "pending_admin_action_status",
  ["PENDING", "APPROVED", "REJECTED", "EXPIRED"],
);

export const adminNotificationTypeEnum = pgEnum("admin_notification_type", [
  "APPROVAL_REQUESTED",
  "REQUEST_APPROVED",
  "REQUEST_REJECTED",
]);

export const clinicVerificationStatusEnum = pgEnum(
  "clinic_verification_status",
  ["PENDING", "VERIFIED", "SUSPENDED"],
);

export const clinicMemberRoleEnum = pgEnum("clinic_member_role", [
  "CLINIC_ADMIN",
  "CLINIC_STAFF",
]);

export const treatmentIntentEnum = pgEnum("treatment_intent", [
  "IMPLANTS",
  "VENEERS_CROWNS",
  "FULL_SMILE",
  "NOT_SURE_YET",
  "OTHER",
]);

export const clinicMediaTypeEnum = pgEnum("clinic_media_type", [
  "VIDEO",
  "IMAGE",
  "POSTER",
  "LOGO",
]);

export const logoSurfaceToneEnum = pgEnum("logo_surface_tone", [
  "LIGHT",
  "DARK",
]);

export const matchStateEnum = pgEnum("match_state", [
  "DISCOVERED",
  "SAVED",
  "PASSED",
  "MATCHED",
  "OFFER_SENT",
  "CONSULTATION_BOOKED",
  "ARCHIVED",
]);

export const consentPurposeEnum = pgEnum("consent_purpose", [
  "MEDICAL_FILE_ACCESS",
  "CROSS_BORDER_TRANSFER_KVKK",
  "DIRECT_MESSAGING",
]);

export const scanStatusEnum = pgEnum("scan_status", [
  "PENDING",
  "CLEAN",
  "QUARANTINED",
]);

export const dentalAngleEnum = pgEnum("dental_angle", [
  "FRONT_SMILE",
  "FRONT_BITE",
  "UPPER_ARCH",
  "LOWER_ARCH",
  "LEFT_SIDE",
  "RIGHT_SIDE",
  "GENERAL",
]);

export const b2bTierEnum = pgEnum("b2b_tier", [
  "VERIFIED",
  "GROWTH",
  "PRIORITY",
]);

export const subscriptionStatusEnum = pgEnum("subscription_status", [
  "ACTIVE",
  "PAST_DUE",
  "CANCELED",
  "TRIALING",
]);

export const creditReasonEnum = pgEnum("credit_reason", [
  "SUBSCRIPTION_GRANT",
  "PACK_PURCHASE",
  "LEAD_UNLOCK",
  "ADMIN_ADJUSTMENT",
  "REFUND",
]);

export const guideChannelEnum = pgEnum("guide_channel", [
  "IN_APP",
  "CALL",
  "WHATSAPP",
  "PORTAL_CHAT",
]);

export const guideAssignmentStatusEnum = pgEnum("guide_assignment_status", [
  "ACTIVE",
  "CLOSED",
]);

// =============================================================================
// 1. IDENTITÉ, AUTH & SESSIONS
// =============================================================================

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    role: userRoleEnum("role").notNull(),
    emailNormalized: text("email_normalized"),
    emailBlindIdx: text("email_blind_idx"),
    phoneBlindIdx: text("phone_blind_idx"),
    passwordHash: text("password_hash").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    isTestAccount: boolean("is_test_account").notNull().default(false),
    lastIp: text("last_ip"),
    lastCountry: text("last_country"),
    lastRegion: text("last_region"),
    lastCity: text("last_city"),
    lastDeviceType: text("last_device_type"),
    lastOs: text("last_os"),
    lastBrowser: text("last_browser"),
    lastDeviceModel: text("last_device_model"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("users_email_blind_idx_uq")
      .on(table.emailBlindIdx)
      .where(sql`${table.emailBlindIdx} IS NOT NULL`),
    uniqueIndex("users_phone_blind_idx_uq")
      .on(table.phoneBlindIdx)
      .where(sql`${table.phoneBlindIdx} IS NOT NULL`),
    index("users_role_idx").on(table.role),
  ],
);

export const userSessions = pgTable(
  "user_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    refreshTokenHash: text("refresh_token_hash").notNull(),
    familyId: uuid("family_id").notNull(),
    mfaVerified: boolean("mfa_verified").notNull().default(false),
    impersonatedByAdminId: uuid("impersonated_by_admin_id").references(
      () => users.id,
      { onDelete: "set null" },
    ),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    replacedBySessionId: uuid("replaced_by_session_id").references(
      (): AnyPgColumn => userSessions.id,
      { onDelete: "set null" },
    ),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("user_sessions_refresh_hash_uq").on(table.refreshTokenHash),
    index("user_sessions_user_family_idx").on(table.userId, table.familyId),
  ],
);

export const userTotpSecrets = pgTable("user_totp_secrets", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  encryptedSecret: text("encrypted_secret").notNull(),
  iv: text("iv").notNull(),
  authTag: text("auth_tag").notNull(),
  keyVersion: integer("key_version").notNull().default(1),
  isEnabled: boolean("is_enabled").notNull().default(false),
  isVerified: boolean("is_verified").notNull().default(false),
  backupCodesHashes: jsonb("backup_codes_hashes")
    .$type<string[]>()
    .notNull()
    .default([]),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
});

// =============================================================================
// 2. PATIENTS, PHI & QUALIFICATION (4 ÉTAPES)
// =============================================================================

export const patientProfiles = pgTable(
  "patient_profiles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: "cascade" }),
    firstNameEnc: text("first_name_enc").notNull(),
    lastNameEnc: text("last_name_enc").notNull(),
    phoneEnc: text("phone_enc"),
    phoneBlindIdx: text("phone_blind_idx"),
    medicalNotesEnc: text("medical_notes_enc"),
    dentalHistoryEnc: text("dental_history_enc"),
    allergiesEnc: text("allergies_enc"),
    keyVersion: integer("key_version").notNull().default(1),
    preferredLocale: text("preferred_locale").notNull().default("en"),
    countryCode: text("country_code").notNull(),
    emailNotificationsOptIn: boolean("email_notifications_opt_in")
      .notNull()
      .default(false),
    emailPromptDismissedAt: timestamp("email_prompt_dismissed_at", {
      withTimezone: true,
    }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("patient_profiles_phone_blind_idx_uq")
      .on(table.phoneBlindIdx)
      .where(sql`${table.phoneBlindIdx} IS NOT NULL`),
  ],
);

export const patientDataKeys = pgTable(
  "patient_data_keys",
  {
    patientId: uuid("patient_id")
      .primaryKey()
      .references(() => patientProfiles.id, { onDelete: "cascade" }),
    wrappedDekCiphertext: text("wrapped_dek_ciphertext"),
    wrappedDekIv: text("wrapped_dek_iv"),
    wrappedDekAuthTag: text("wrapped_dek_auth_tag"),
    masterKeyVersion: integer("master_key_version").notNull().default(1),
    shreddedAt: timestamp("shredded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "patient_data_keys_shred_state_chk",
      sql`(${table.wrappedDekCiphertext} IS NOT NULL AND ${table.shreddedAt} IS NULL) OR (${table.wrappedDekCiphertext} IS NULL AND ${table.shreddedAt} IS NOT NULL)`,
    ),
  ],
);

export const qualificationSubmissions = pgTable(
  "qualification_submissions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, { onDelete: "cascade" }),
    schemaVersion: integer("schema_version").notNull().default(1),
    step1TreatmentIntent: treatmentIntentEnum("step1_treatment_intent").notNull(),
    step2Priorities: jsonb("step2_priorities")
      .$type<string[]>()
      .notNull()
      .default([]),
    step3BudgetEurMax: integer("step3_budget_eur_max"),
    step3PreferredTimeline: text("step3_preferred_timeline").notNull(),
    step4Availability: jsonb("step4_availability")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    rawAnswers: jsonb("raw_answers")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("qualification_submissions_patient_idx").on(table.patientId),
  ],
);

// =============================================================================
// 3. CLINIQUES MULTI-TENANT & OFFRES TRANSPARENTES
// =============================================================================

export const clinics = pgTable(
  "clinics",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    legalName: text("legal_name").notNull(),
    countryCode: text("country_code").notNull(),
    city: text("city").notNull(),
    district: text("district").notNull(),
    verificationStatus: clinicVerificationStatusEnum("verification_status")
      .notNull()
      .default("PENDING"),
    languagesSpoken: text("languages_spoken").array().notNull(),
    aftercarePolicy: text("aftercare_policy").notNull(),
    logoObjectKey: text("logo_object_key"),
    logoSurfaceTone: logoSurfaceToneEnum("logo_surface_tone")
      .notNull()
      .default("LIGHT"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("clinics_verification_status_idx").on(table.verificationStatus),
  ],
);

export const clinicMembers = pgTable(
  "clinic_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    memberRole: clinicMemberRoleEnum("member_role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("clinic_members_clinic_user_uq").on(
      table.clinicId,
      table.userId,
    ),
    index("clinic_members_user_idx").on(table.userId),
  ],
);

export const clinicAccreditations = pgTable(
  "clinic_accreditations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id, { onDelete: "cascade" }),
    authority: text("authority").notNull(),
    certificateNumber: text("certificate_number").notNull(),
    validFrom: timestamp("valid_from", { withTimezone: true }).notNull(),
    validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
    verifiedByAdminId: uuid("verified_by_admin_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("clinic_accreditations_clinic_idx").on(table.clinicId),
    check(
      "clinic_accreditations_validity_chk",
      sql`${table.validUntil} > ${table.validFrom}`,
    ),
  ],
);

export const treatments = pgTable("treatments", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: text("slug").notNull().unique(),
  category: text("category").notNull(),
  nameEn: text("name_en").notNull(),
  descriptionEn: text("description_en").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const clinicTreatments = pgTable(
  "clinic_treatments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id, { onDelete: "cascade" }),
    treatmentId: uuid("treatment_id")
      .notNull()
      .references(() => treatments.id, { onDelete: "restrict" }),
    priceMinEur: integer("price_min_eur").notNull(),
    priceMaxEur: integer("price_max_eur").notNull(),
    stayDaysMin: integer("stay_days_min").notNull(),
    stayDaysMax: integer("stay_days_max").notNull(),
    visitsCount: integer("visits_count").notNull(),
    remoteAftercareIncluded: boolean("remote_aftercare_included")
      .notNull()
      .default(false),
    priceConfirmedByClinicDisclaimer: text(
      "price_confirmed_by_clinic_disclaimer",
    )
      .notNull()
      .default("Treatment prices are set and confirmed by each clinic."),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("clinic_treatments_clinic_treatment_uq").on(
      table.clinicId,
      table.treatmentId,
    ),
    check("clinic_treatments_price_min_chk", sql`${table.priceMinEur} >= 0`),
    check(
      "clinic_treatments_price_range_chk",
      sql`${table.priceMaxEur} >= ${table.priceMinEur}`,
    ),
    check("clinic_treatments_stay_min_chk", sql`${table.stayDaysMin} >= 1`),
    check(
      "clinic_treatments_stay_range_chk",
      sql`${table.stayDaysMax} >= ${table.stayDaysMin}`,
    ),
    check("clinic_treatments_visits_chk", sql`${table.visitsCount} >= 1`),
  ],
);

export const clinicMedia = pgTable(
  "clinic_media",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id, { onDelete: "cascade" }),
    bucketName: text("bucket_name").notNull().default("syc-public-media"),
    objectKey: text("object_key").notNull(),
    mediaType: clinicMediaTypeEnum("media_type").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("clinic_media_clinic_idx").on(table.clinicId),
    check(
      "clinic_media_public_bucket_chk",
      sql`${table.bucketName} = 'syc-public-media'`,
    ),
  ],
);

// =============================================================================
// 4. MODÈLE ÉCONOMIQUE B2B (PARTIE REFERENCED BY MATCHES)
// =============================================================================

export const b2bPlans = pgTable("b2b_plans", {
  id: uuid("id").defaultRandom().primaryKey(),
  tier: b2bTierEnum("tier").notNull().unique(),
  monthlyPriceEurCents: integer("monthly_price_eur_cents").notNull(),
  includedMonthlyCredits: integer("included_monthly_credits").notNull(),
  features: jsonb("features")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const clinicSubscriptions = pgTable(
  "clinic_subscriptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id, { onDelete: "cascade" }),
    planId: uuid("plan_id")
      .notNull()
      .references(() => b2bPlans.id, { onDelete: "restrict" }),
    stripeCustomerId: text("stripe_customer_id").notNull(),
    stripeSubscriptionId: text("stripe_subscription_id").unique(),
    status: subscriptionStatusEnum("status").notNull(),
    currentPeriodStart: timestamp("current_period_start", {
      withTimezone: true,
    }).notNull(),
    currentPeriodEnd: timestamp("current_period_end", {
      withTimezone: true,
    }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("clinic_subscriptions_clinic_idx").on(table.clinicId)],
);

export const visibilityBoosts = pgTable(
  "visibility_boosts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id, { onDelete: "cascade" }),
    targetTreatmentId: uuid("target_treatment_id").references(
      () => treatments.id,
      { onDelete: "set null" },
    ),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    budgetCapEurCents: integer("budget_cap_eur_cents").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("visibility_boosts_clinic_idx").on(table.clinicId),
    check("visibility_boosts_window_chk", sql`${table.endsAt} > ${table.startsAt}`),
    check("visibility_boosts_budget_chk", sql`${table.budgetCapEurCents} > 0`),
  ],
);

export const creditLedger = pgTable(
  "credit_ledger",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id, { onDelete: "restrict" }),
    delta: integer("delta").notNull(),
    balanceAfter: integer("balance_after").notNull(),
    reason: creditReasonEnum("reason").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    referenceId: uuid("reference_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("credit_ledger_clinic_created_idx").on(
      table.clinicId,
      table.createdAt,
    ),
    check("credit_ledger_delta_nonzero_chk", sql`${table.delta} <> 0`),
    check(
      "credit_ledger_balance_nonneg_chk",
      sql`${table.balanceAfter} >= 0`,
    ),
  ],
);

export const stripeWebhookEvents = pgTable("stripe_webhook_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  stripeEventId: text("stripe_event_id").notNull().unique(),
  eventType: text("event_type").notNull(),
  payloadSummary: jsonb("payload_summary")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  processedAt: timestamp("processed_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// =============================================================================
// 5. MOTEUR DE MATCHING ASYMÉTRIQUE, CONSENTEMENTS & FICHIERS MÉDICAUX
// =============================================================================

export const matches = pgTable(
  "matches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, { onDelete: "cascade" }),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id, { onDelete: "cascade" }),
    qualificationId: uuid("qualification_id")
      .notNull()
      .references(() => qualificationSubmissions.id, { onDelete: "cascade" }),
    suitabilityScore: integer("suitability_score").notNull(),
    visibilityBoostApplied: boolean("visibility_boost_applied")
      .notNull()
      .default(false),
    boostId: uuid("boost_id").references(() => visibilityBoosts.id, {
      onDelete: "set null",
    }),
    fitReasons: jsonb("fit_reasons")
      .$type<Array<{ code: string; label: string }>>()
      .notNull()
      .default([]),
    state: matchStateEnum("state").notNull().default("DISCOVERED"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("matches_patient_clinic_qual_uq").on(
      table.patientId,
      table.clinicId,
      table.qualificationId,
    ),
    index("matches_clinic_state_idx").on(table.clinicId, table.state),
    check(
      "matches_suitability_score_chk",
      sql`${table.suitabilityScore} >= 0 AND ${table.suitabilityScore} <= 100`,
    ),
  ],
);

export const patientConsents = pgTable(
  "patient_consents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, { onDelete: "cascade" }),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id, { onDelete: "cascade" }),
    purpose: consentPurposeEnum("purpose").notNull(),
    grantedAt: timestamp("granted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    ipHash: text("ip_hash").notNull(),
    userAgentHash: text("user_agent_hash").notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    index("patient_consents_lookup_idx").on(
      table.patientId,
      table.clinicId,
      table.purpose,
      table.revokedAt,
    ),
  ],
);

export const medicalFiles = pgTable(
  "medical_files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, { onDelete: "cascade" }),
    bucketName: text("bucket_name").notNull().default("syc-medical-vault"),
    objectKey: text("object_key").notNull().unique(),
    sha256: text("sha256").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    scanStatus: scanStatusEnum("scan_status").notNull().default("PENDING"),
    dentalAngle: dentalAngleEnum("dental_angle").notNull().default("GENERAL"),
    sharedWithConsultant: boolean("shared_with_consultant")
      .notNull()
      .default(false),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("medical_files_patient_idx").on(table.patientId),
    index("medical_files_patient_angle_idx").on(
      table.patientId,
      table.dentalAngle,
    ),
    check(
      "medical_files_private_bucket_chk",
      sql`${table.bucketName} LIKE 'syc-medical-vault%'`,
    ),
    check("medical_files_size_positive_chk", sql`${table.sizeBytes} > 0`),
    check(
      "medical_files_sha256_len_chk",
      sql`char_length(${table.sha256}) = 64`,
    ),
  ],
);

// =============================================================================
// 6. ACCOMPAGNEMENT HUMAIN & AUDIT IMMUABLE
// =============================================================================

export const patientGuides = pgTable("patient_guides", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  displayName: text("display_name").notNull(),
  languages: text("languages").array().notNull(),
  supportedChannels: guideChannelEnum("supported_channels").array().notNull(),
  phoneE164: text("phone_e164"),
  whatsappE164: text("whatsapp_e164"),
  isAvailable: boolean("is_available").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const consultantMessages = pgTable(
  "consultant_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    assignmentId: uuid("assignment_id")
      .notNull()
      .references(() => guideAssignments.id, { onDelete: "cascade" }),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, { onDelete: "cascade" }),
    senderUserId: uuid("sender_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    senderRole: userRoleEnum("sender_role").notNull(),
    bodyCiphertext: text("body_ciphertext").notNull(),
    bodyIv: text("body_iv").notNull(),
    bodyAuthTag: text("body_auth_tag").notNull(),
    keyVersion: integer("key_version").notNull().default(1),
    attachedMedicalFileId: uuid("attached_medical_file_id").references(
      () => medicalFiles.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("consultant_messages_assignment_created_idx").on(
      table.assignmentId,
      table.createdAt,
    ),
    index("consultant_messages_patient_idx").on(table.patientId),
  ],
);

export const guideAssignments = pgTable(
  "guide_assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, { onDelete: "cascade" }),
    guideId: uuid("guide_id")
      .notNull()
      .references(() => patientGuides.id, { onDelete: "restrict" }),
    preferredChannel: guideChannelEnum("preferred_channel").notNull(),
    status: guideAssignmentStatusEnum("status").notNull().default("ACTIVE"),
    assignedAt: timestamp("assigned_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (table) => [
    index("guide_assignments_guide_status_idx").on(table.guideId, table.status),
    index("guide_assignments_patient_idx").on(table.patientId),
  ],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorUserId: uuid("actor_user_id"),
    actorRole: text("actor_role"),
    action: text("action").notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: uuid("resource_id"),
    clinicId: uuid("clinic_id"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("audit_logs_clinic_created_idx").on(table.clinicId, table.createdAt),
    index("audit_logs_actor_idx").on(table.actorUserId, table.createdAt),
  ],
);

// =============================================================================
// 7. OFFRES CLINIQUES & MESSAGERIE CHIFFRÉE (PHASE 4)
// =============================================================================

export const clinicOffers = pgTable(
  "clinic_offers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    matchId: uuid("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id, { onDelete: "cascade" }),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, { onDelete: "cascade" }),
    confirmedPriceEur: integer("confirmed_price_eur").notNull(),
    stayDays: integer("stay_days").notNull(),
    visitsCount: integer("visits_count").notNull(),
    inclusions: jsonb("inclusions").$type<string[]>().notNull().default([]),
    aftercareProtocol: text("aftercare_protocol").notNull(),
    clinicMessage: text("clinic_message").notNull(),
    sentByUserId: uuid("sent_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("clinic_offers_match_idx").on(table.matchId),
    index("clinic_offers_clinic_idx").on(table.clinicId),
    check("clinic_offers_price_chk", sql`${table.confirmedPriceEur} >= 0`),
    check("clinic_offers_stay_chk", sql`${table.stayDays} >= 1`),
    check("clinic_offers_visits_chk", sql`${table.visitsCount} >= 1`),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    matchId: uuid("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, { onDelete: "cascade" }),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id, { onDelete: "cascade" }),
    senderUserId: uuid("sender_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    senderRole: userRoleEnum("sender_role").notNull(),
    ciphertext: text("ciphertext").notNull(),
    iv: text("iv").notNull(),
    authTag: text("auth_tag").notNull(),
    keyVersion: integer("key_version").notNull().default(1),
    attachedMedicalFileId: uuid("attached_medical_file_id").references(
      () => medicalFiles.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("messages_match_created_idx").on(table.matchId, table.createdAt),
    index("messages_patient_idx").on(table.patientId),
  ],
);

// =============================================================================
// 8. CONCIERGE CONVERSATIONNEL & BASE CLINIQUES ENRICHISSABLE (PHASE 5.5)
// =============================================================================

export const clinicKnowledgeEntryTypeEnum = pgEnum(
  "clinic_knowledge_entry_type",
  ["SPECIALTY", "HIGHLIGHT", "PRACTITIONER", "FAQ"],
);

export const clinicKnowledgeEntries = pgTable(
  "clinic_knowledge_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => clinics.id, { onDelete: "cascade" }),
    entryType: clinicKnowledgeEntryTypeEnum("entry_type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    tags: text("tags").array().notNull().default([]),
    anxietyFriendly: boolean("anxiety_friendly").notNull().default(false),
    sedationAvailable: boolean("sedation_available").notNull().default(false),
    inHouseLab: boolean("in_house_lab").notNull().default(false),
    vipTransfer: boolean("vip_transfer").notNull().default(false),
    searchText: text("search_text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("clinic_knowledge_clinic_idx").on(table.clinicId)],
);

export const conciergeThreads = pgTable(
  "concierge_threads",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, { onDelete: "cascade" }),
    qualificationId: uuid("qualification_id").references(
      () => qualificationSubmissions.id,
      { onDelete: "set null" },
    ),
    extractedPreferences: jsonb("extracted_preferences")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    lastRecommendedClinicIds: uuid("last_recommended_clinic_ids")
      .array()
      .notNull()
      .default([]),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("concierge_threads_patient_uq").on(table.patientId),
  ],
);

export const conciergeTurns = pgTable(
  "concierge_turns",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => conciergeThreads.id, { onDelete: "cascade" }),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patientProfiles.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    contentCiphertext: text("content_ciphertext").notNull(),
    iv: text("iv").notNull(),
    authTag: text("auth_tag").notNull(),
    keyVersion: integer("key_version").notNull().default(1),
    extractedPreferencesSnapshot: jsonb("extracted_preferences_snapshot")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    recommendedClinicIds: uuid("recommended_clinic_ids")
      .array()
      .notNull()
      .default([]),
    handoffToGuide: boolean("handoff_to_guide").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("concierge_turns_thread_created_idx").on(
      table.threadId,
      table.createdAt,
    ),
    index("concierge_turns_patient_idx").on(table.patientId),
    check(
      "concierge_turns_role_chk",
      sql`${table.role} IN ('PATIENT', 'CONCIERGE')`,
    ),
  ],
);

// =============================================================================
// 8. MAKER-CHECKER PENDING ADMIN ACTIONS (SUPER_ADMIN APPROVAL QUEUE)
// =============================================================================

export const pendingAdminActions = pgTable(
  "pending_admin_actions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    requestedByAdminId: uuid("requested_by_admin_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    method: text("method").notNull(),
    routePath: text("route_path").notNull(),
    actionType: text("action_type").notNull(),
    targetResource: text("target_resource").notNull(),
    targetId: text("target_id"),
    payloadJson: jsonb("payload_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    payloadHash: text("payload_hash").notNull(),
    status: pendingAdminActionStatusEnum("status").notNull().default("PENDING"),
    reviewedBy: uuid("reviewed_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    expiresAt: timestamp("expires_at", { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '7 days'`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("pending_admin_actions_status_idx").on(table.status, table.createdAt),
    index("pending_admin_actions_requester_idx").on(
      table.requestedByAdminId,
      table.createdAt,
    ),
  ],
);

export const adminNotifications = pgTable(
  "admin_notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    recipientUserId: uuid("recipient_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: adminNotificationTypeEnum("type").notNull(),
    title: text("title").notNull(),
    message: text("message").notNull(),
    relatedApprovalId: uuid("related_approval_id").references(
      () => pendingAdminActions.id,
      { onDelete: "set null" },
    ),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("admin_notifications_recipient_idx").on(
      table.recipientUserId,
      table.readAt,
      table.createdAt,
    ),
  ],
);
