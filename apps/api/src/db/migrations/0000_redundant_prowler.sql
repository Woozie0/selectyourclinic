CREATE TYPE "public"."b2b_tier" AS ENUM('VERIFIED', 'GROWTH', 'PRIORITY');--> statement-breakpoint
CREATE TYPE "public"."clinic_media_type" AS ENUM('VIDEO', 'IMAGE', 'POSTER');--> statement-breakpoint
CREATE TYPE "public"."clinic_member_role" AS ENUM('CLINIC_ADMIN', 'CLINIC_STAFF');--> statement-breakpoint
CREATE TYPE "public"."clinic_verification_status" AS ENUM('PENDING', 'VERIFIED', 'SUSPENDED');--> statement-breakpoint
CREATE TYPE "public"."consent_purpose" AS ENUM('MEDICAL_FILE_ACCESS', 'CROSS_BORDER_TRANSFER_KVKK', 'DIRECT_MESSAGING');--> statement-breakpoint
CREATE TYPE "public"."credit_reason" AS ENUM('SUBSCRIPTION_GRANT', 'PACK_PURCHASE', 'LEAD_UNLOCK', 'ADMIN_ADJUSTMENT', 'REFUND');--> statement-breakpoint
CREATE TYPE "public"."guide_assignment_status" AS ENUM('ACTIVE', 'CLOSED');--> statement-breakpoint
CREATE TYPE "public"."guide_channel" AS ENUM('CALL', 'WHATSAPP', 'PORTAL_CHAT');--> statement-breakpoint
CREATE TYPE "public"."match_state" AS ENUM('DISCOVERED', 'SAVED', 'PASSED', 'MATCHED', 'OFFER_SENT', 'CONSULTATION_BOOKED', 'ARCHIVED');--> statement-breakpoint
CREATE TYPE "public"."scan_status" AS ENUM('PENDING', 'CLEAN', 'QUARANTINED');--> statement-breakpoint
CREATE TYPE "public"."subscription_status" AS ENUM('ACTIVE', 'PAST_DUE', 'CANCELED', 'TRIALING');--> statement-breakpoint
CREATE TYPE "public"."treatment_intent" AS ENUM('IMPLANTS', 'VENEERS_CROWNS', 'FULL_SMILE', 'NOT_SURE_YET', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('PATIENT', 'CLINIC_ADMIN', 'CLINIC_STAFF', 'PATIENT_GUIDE', 'PLATFORM_ADMIN');--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_user_id" uuid,
	"actor_role" text,
	"action" text NOT NULL,
	"resource_type" text NOT NULL,
	"resource_id" uuid,
	"clinic_id" uuid,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "b2b_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tier" "b2b_tier" NOT NULL,
	"monthly_price_eur_cents" integer NOT NULL,
	"included_monthly_credits" integer NOT NULL,
	"features" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "b2b_plans_tier_unique" UNIQUE("tier")
);
--> statement-breakpoint
CREATE TABLE "clinic_accreditations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"authority" text NOT NULL,
	"certificate_number" text NOT NULL,
	"valid_from" timestamp with time zone NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"verified_by_admin_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_accreditations_validity_chk" CHECK ("clinic_accreditations"."valid_until" > "clinic_accreditations"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "clinic_media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"bucket_name" text DEFAULT 'syc-public-media' NOT NULL,
	"object_key" text NOT NULL,
	"media_type" "clinic_media_type" NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_media_public_bucket_chk" CHECK ("clinic_media"."bucket_name" = 'syc-public-media')
);
--> statement-breakpoint
CREATE TABLE "clinic_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"member_role" "clinic_member_role" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clinic_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"stripe_customer_id" text NOT NULL,
	"stripe_subscription_id" text,
	"status" "subscription_status" NOT NULL,
	"current_period_start" timestamp with time zone NOT NULL,
	"current_period_end" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_subscriptions_stripe_subscription_id_unique" UNIQUE("stripe_subscription_id")
);
--> statement-breakpoint
CREATE TABLE "clinic_treatments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"treatment_id" uuid NOT NULL,
	"price_min_eur" integer NOT NULL,
	"price_max_eur" integer NOT NULL,
	"stay_days_min" integer NOT NULL,
	"stay_days_max" integer NOT NULL,
	"visits_count" integer NOT NULL,
	"remote_aftercare_included" boolean DEFAULT false NOT NULL,
	"price_confirmed_by_clinic_disclaimer" text DEFAULT 'Treatment prices are set and confirmed by each clinic.' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_treatments_price_min_chk" CHECK ("clinic_treatments"."price_min_eur" >= 0),
	CONSTRAINT "clinic_treatments_price_range_chk" CHECK ("clinic_treatments"."price_max_eur" >= "clinic_treatments"."price_min_eur"),
	CONSTRAINT "clinic_treatments_stay_min_chk" CHECK ("clinic_treatments"."stay_days_min" >= 1),
	CONSTRAINT "clinic_treatments_stay_range_chk" CHECK ("clinic_treatments"."stay_days_max" >= "clinic_treatments"."stay_days_min"),
	CONSTRAINT "clinic_treatments_visits_chk" CHECK ("clinic_treatments"."visits_count" >= 1)
);
--> statement-breakpoint
CREATE TABLE "clinics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"legal_name" text NOT NULL,
	"country_code" text NOT NULL,
	"city" text NOT NULL,
	"district" text NOT NULL,
	"verification_status" "clinic_verification_status" DEFAULT 'PENDING' NOT NULL,
	"languages_spoken" text[] NOT NULL,
	"aftercare_policy" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinics_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "credit_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"delta" integer NOT NULL,
	"balance_after" integer NOT NULL,
	"reason" "credit_reason" NOT NULL,
	"idempotency_key" text NOT NULL,
	"reference_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_ledger_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "credit_ledger_delta_nonzero_chk" CHECK ("credit_ledger"."delta" <> 0),
	CONSTRAINT "credit_ledger_balance_nonneg_chk" CHECK ("credit_ledger"."balance_after" >= 0)
);
--> statement-breakpoint
CREATE TABLE "guide_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"guide_id" uuid NOT NULL,
	"preferred_channel" "guide_channel" NOT NULL,
	"status" "guide_assignment_status" DEFAULT 'ACTIVE' NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"clinic_id" uuid NOT NULL,
	"qualification_id" uuid NOT NULL,
	"suitability_score" integer NOT NULL,
	"visibility_boost_applied" boolean DEFAULT false NOT NULL,
	"boost_id" uuid,
	"fit_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"state" "match_state" DEFAULT 'DISCOVERED' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "matches_suitability_score_chk" CHECK ("matches"."suitability_score" >= 0 AND "matches"."suitability_score" <= 100)
);
--> statement-breakpoint
CREATE TABLE "medical_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"bucket_name" text DEFAULT 'syc-medical-vault' NOT NULL,
	"object_key" text NOT NULL,
	"sha256" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"scan_status" "scan_status" DEFAULT 'PENDING' NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "medical_files_object_key_unique" UNIQUE("object_key"),
	CONSTRAINT "medical_files_private_bucket_chk" CHECK ("medical_files"."bucket_name" = 'syc-medical-vault'),
	CONSTRAINT "medical_files_size_positive_chk" CHECK ("medical_files"."size_bytes" > 0),
	CONSTRAINT "medical_files_sha256_len_chk" CHECK (char_length("medical_files"."sha256") = 64)
);
--> statement-breakpoint
CREATE TABLE "patient_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"clinic_id" uuid NOT NULL,
	"purpose" "consent_purpose" NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_hash" text NOT NULL,
	"user_agent_hash" text NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "patient_data_keys" (
	"patient_id" uuid PRIMARY KEY NOT NULL,
	"wrapped_dek_ciphertext" text,
	"wrapped_dek_iv" text,
	"wrapped_dek_auth_tag" text,
	"master_key_version" integer DEFAULT 1 NOT NULL,
	"shredded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_data_keys_shred_state_chk" CHECK (("patient_data_keys"."wrapped_dek_ciphertext" IS NOT NULL AND "patient_data_keys"."shredded_at" IS NULL) OR ("patient_data_keys"."wrapped_dek_ciphertext" IS NULL AND "patient_data_keys"."shredded_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "patient_guides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"display_name" text NOT NULL,
	"languages" text[] NOT NULL,
	"supported_channels" "guide_channel"[] NOT NULL,
	"is_available" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_guides_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "patient_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"first_name_enc" text NOT NULL,
	"last_name_enc" text NOT NULL,
	"phone_enc" text,
	"phone_blind_idx" text,
	"medical_notes_enc" text,
	"dental_history_enc" text,
	"allergies_enc" text,
	"key_version" integer DEFAULT 1 NOT NULL,
	"preferred_locale" text DEFAULT 'en' NOT NULL,
	"country_code" text NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_profiles_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "qualification_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"step1_treatment_intent" "treatment_intent" NOT NULL,
	"step2_priorities" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"step3_budget_eur_max" integer,
	"step3_preferred_timeline" text NOT NULL,
	"step4_availability" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"raw_answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stripe_webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"stripe_event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload_summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stripe_webhook_events_stripe_event_id_unique" UNIQUE("stripe_event_id")
);
--> statement-breakpoint
CREATE TABLE "treatments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"category" text NOT NULL,
	"name_en" text NOT NULL,
	"description_en" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "treatments_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "user_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"refresh_token_hash" text NOT NULL,
	"family_id" uuid NOT NULL,
	"revoked_at" timestamp with time zone,
	"replaced_by_session_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_totp_secrets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"encrypted_secret" text NOT NULL,
	"iv" text NOT NULL,
	"auth_tag" text NOT NULL,
	"key_version" integer DEFAULT 1 NOT NULL,
	"is_enabled" boolean DEFAULT false NOT NULL,
	"is_verified" boolean DEFAULT false NOT NULL,
	"backup_codes_hashes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_at" timestamp with time zone,
	CONSTRAINT "user_totp_secrets_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"role" "user_role" NOT NULL,
	"email_normalized" text NOT NULL,
	"email_blind_idx" text NOT NULL,
	"password_hash" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "visibility_boosts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"target_treatment_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"budget_cap_eur_cents" integer NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visibility_boosts_window_chk" CHECK ("visibility_boosts"."ends_at" > "visibility_boosts"."starts_at"),
	CONSTRAINT "visibility_boosts_budget_chk" CHECK ("visibility_boosts"."budget_cap_eur_cents" > 0)
);
--> statement-breakpoint
ALTER TABLE "clinic_accreditations" ADD CONSTRAINT "clinic_accreditations_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic_accreditations" ADD CONSTRAINT "clinic_accreditations_verified_by_admin_id_users_id_fk" FOREIGN KEY ("verified_by_admin_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic_media" ADD CONSTRAINT "clinic_media_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic_members" ADD CONSTRAINT "clinic_members_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic_members" ADD CONSTRAINT "clinic_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic_subscriptions" ADD CONSTRAINT "clinic_subscriptions_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic_subscriptions" ADD CONSTRAINT "clinic_subscriptions_plan_id_b2b_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."b2b_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic_treatments" ADD CONSTRAINT "clinic_treatments_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinic_treatments" ADD CONSTRAINT "clinic_treatments_treatment_id_treatments_id_fk" FOREIGN KEY ("treatment_id") REFERENCES "public"."treatments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guide_assignments" ADD CONSTRAINT "guide_assignments_patient_id_patient_profiles_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guide_assignments" ADD CONSTRAINT "guide_assignments_guide_id_patient_guides_id_fk" FOREIGN KEY ("guide_id") REFERENCES "public"."patient_guides"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_patient_id_patient_profiles_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_qualification_id_qualification_submissions_id_fk" FOREIGN KEY ("qualification_id") REFERENCES "public"."qualification_submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_boost_id_visibility_boosts_id_fk" FOREIGN KEY ("boost_id") REFERENCES "public"."visibility_boosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medical_files" ADD CONSTRAINT "medical_files_patient_id_patient_profiles_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_patient_id_patient_profiles_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_data_keys" ADD CONSTRAINT "patient_data_keys_patient_id_patient_profiles_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_guides" ADD CONSTRAINT "patient_guides_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_profiles" ADD CONSTRAINT "patient_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qualification_submissions" ADD CONSTRAINT "qualification_submissions_patient_id_patient_profiles_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_replaced_by_session_id_user_sessions_id_fk" FOREIGN KEY ("replaced_by_session_id") REFERENCES "public"."user_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_totp_secrets" ADD CONSTRAINT "user_totp_secrets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visibility_boosts" ADD CONSTRAINT "visibility_boosts_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visibility_boosts" ADD CONSTRAINT "visibility_boosts_target_treatment_id_treatments_id_fk" FOREIGN KEY ("target_treatment_id") REFERENCES "public"."treatments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_clinic_created_idx" ON "audit_logs" USING btree ("clinic_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_actor_idx" ON "audit_logs" USING btree ("actor_user_id","created_at");--> statement-breakpoint
CREATE INDEX "clinic_accreditations_clinic_idx" ON "clinic_accreditations" USING btree ("clinic_id");--> statement-breakpoint
CREATE INDEX "clinic_media_clinic_idx" ON "clinic_media" USING btree ("clinic_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_members_clinic_user_uq" ON "clinic_members" USING btree ("clinic_id","user_id");--> statement-breakpoint
CREATE INDEX "clinic_members_user_idx" ON "clinic_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "clinic_subscriptions_clinic_idx" ON "clinic_subscriptions" USING btree ("clinic_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clinic_treatments_clinic_treatment_uq" ON "clinic_treatments" USING btree ("clinic_id","treatment_id");--> statement-breakpoint
CREATE INDEX "clinics_verification_status_idx" ON "clinics" USING btree ("verification_status");--> statement-breakpoint
CREATE INDEX "credit_ledger_clinic_created_idx" ON "credit_ledger" USING btree ("clinic_id","created_at");--> statement-breakpoint
CREATE INDEX "guide_assignments_guide_status_idx" ON "guide_assignments" USING btree ("guide_id","status");--> statement-breakpoint
CREATE INDEX "guide_assignments_patient_idx" ON "guide_assignments" USING btree ("patient_id");--> statement-breakpoint
CREATE UNIQUE INDEX "matches_patient_clinic_qual_uq" ON "matches" USING btree ("patient_id","clinic_id","qualification_id");--> statement-breakpoint
CREATE INDEX "matches_clinic_state_idx" ON "matches" USING btree ("clinic_id","state");--> statement-breakpoint
CREATE INDEX "medical_files_patient_idx" ON "medical_files" USING btree ("patient_id");--> statement-breakpoint
CREATE INDEX "patient_consents_lookup_idx" ON "patient_consents" USING btree ("patient_id","clinic_id","purpose","revoked_at");--> statement-breakpoint
CREATE INDEX "patient_profiles_phone_blind_idx" ON "patient_profiles" USING btree ("phone_blind_idx");--> statement-breakpoint
CREATE INDEX "qualification_submissions_patient_idx" ON "qualification_submissions" USING btree ("patient_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_sessions_refresh_hash_uq" ON "user_sessions" USING btree ("refresh_token_hash");--> statement-breakpoint
CREATE INDEX "user_sessions_user_family_idx" ON "user_sessions" USING btree ("user_id","family_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_blind_idx_uq" ON "users" USING btree ("email_blind_idx");--> statement-breakpoint
CREATE INDEX "users_role_idx" ON "users" USING btree ("role");--> statement-breakpoint
CREATE INDEX "visibility_boosts_clinic_idx" ON "visibility_boosts" USING btree ("clinic_id");