CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
ALTER TYPE "public"."clinic_media_type" ADD VALUE IF NOT EXISTS 'LOGO';--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "public"."logo_surface_tone" AS ENUM ('LIGHT', 'DARK');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
ALTER TABLE "clinics" ADD COLUMN IF NOT EXISTS "logo_object_key" text;--> statement-breakpoint
ALTER TABLE "clinics" ADD COLUMN IF NOT EXISTS "logo_surface_tone" "logo_surface_tone" DEFAULT 'LIGHT' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "public"."clinic_knowledge_entry_type" AS ENUM ('SPECIALTY', 'HIGHLIGHT', 'PRACTITIONER', 'FAQ');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clinic_knowledge_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"entry_type" "clinic_knowledge_entry_type" NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"anxiety_friendly" boolean DEFAULT false NOT NULL,
	"sedation_available" boolean DEFAULT false NOT NULL,
	"in_house_lab" boolean DEFAULT false NOT NULL,
	"vip_transfer" boolean DEFAULT false NOT NULL,
	"search_text" text NOT NULL,
	"search_document" tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce("title", '') || ' ' || coalesce("body", '') || ' ' || coalesce("search_text", ''))) STORED,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "concierge_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"qualification_id" uuid,
	"extracted_preferences" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_recommended_clinic_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "concierge_turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"role" text NOT NULL,
	"content_ciphertext" text NOT NULL,
	"iv" text NOT NULL,
	"auth_tag" text NOT NULL,
	"key_version" integer DEFAULT 1 NOT NULL,
	"extracted_preferences_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"recommended_clinic_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"handoff_to_guide" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "concierge_turns_role_chk" CHECK ("concierge_turns"."role" IN ('PATIENT', 'CONCIERGE'))
);--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "clinic_knowledge_entries" ADD CONSTRAINT "clinic_knowledge_entries_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "concierge_threads" ADD CONSTRAINT "concierge_threads_patient_id_patient_profiles_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient_profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "concierge_threads" ADD CONSTRAINT "concierge_threads_qualification_id_qualification_submissions_id_fk" FOREIGN KEY ("qualification_id") REFERENCES "public"."qualification_submissions"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "concierge_turns" ADD CONSTRAINT "concierge_turns_thread_id_concierge_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."concierge_threads"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "concierge_turns" ADD CONSTRAINT "concierge_turns_patient_id_patient_profiles_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patient_profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clinic_knowledge_clinic_idx" ON "clinic_knowledge_entries" USING btree ("clinic_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clinic_knowledge_search_doc_gin_idx" ON "clinic_knowledge_entries" USING gin ("search_document");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clinic_knowledge_search_trgm_idx" ON "clinic_knowledge_entries" USING gin ("search_text" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clinics_name_trgm_idx" ON "clinics" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clinics_district_trgm_idx" ON "clinics" USING gin ("district" gin_trgm_ops);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "concierge_threads_patient_uq" ON "concierge_threads" USING btree ("patient_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "concierge_turns_thread_created_idx" ON "concierge_turns" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "concierge_turns_patient_idx" ON "concierge_turns" USING btree ("patient_id");
