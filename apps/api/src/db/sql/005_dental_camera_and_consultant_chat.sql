-- =============================================================================
-- SelectYourClinic — Phase 8: Guided Dental Camera (6-Angle Vault) &
-- Live Encrypted Consultant Chat (FORCE RLS + Patient DEK Encryption)
-- =============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'dental_angle') THEN
    CREATE TYPE dental_angle AS ENUM (
      'FRONT_SMILE',
      'FRONT_BITE',
      'UPPER_ARCH',
      'LOWER_ARCH',
      'LEFT_SIDE',
      'RIGHT_SIDE',
      'GENERAL'
    );
  END IF;
END
$$;

-- 1. Extend medical_files for 6-angle dental captures, consultant sharing, and managed S3 bucket naming
ALTER TABLE medical_files
  ADD COLUMN IF NOT EXISTS dental_angle dental_angle NOT NULL DEFAULT 'GENERAL',
  ADD COLUMN IF NOT EXISTS shared_with_consultant boolean NOT NULL DEFAULT false;

ALTER TABLE medical_files
  DROP CONSTRAINT IF EXISTS medical_files_private_bucket_chk;

ALTER TABLE medical_files
  ADD CONSTRAINT medical_files_private_bucket_chk
  CHECK (bucket_name LIKE 'syc-medical-vault%');

CREATE INDEX IF NOT EXISTS medical_files_patient_angle_idx
  ON medical_files (patient_id, dental_angle);

-- 2. Extend patient_guides with consultant phone / WhatsApp E.164 contact fields
ALTER TABLE patient_guides
  ADD COLUMN IF NOT EXISTS phone_e164 text,
  ADD COLUMN IF NOT EXISTS whatsapp_e164 text;

-- 3. Encrypted consultant_messages table (DEK-encrypted with patient's key, FORCE RLS)
CREATE TABLE IF NOT EXISTS consultant_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES guide_assignments(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
  sender_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_role user_role NOT NULL,
  body_ciphertext text NOT NULL,
  body_iv text NOT NULL,
  body_auth_tag text NOT NULL,
  key_version integer NOT NULL DEFAULT 1,
  attached_medical_file_id uuid REFERENCES medical_files(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS consultant_messages_assignment_created_idx
  ON consultant_messages (assignment_id, created_at);

CREATE INDEX IF NOT EXISTS consultant_messages_patient_idx
  ON consultant_messages (patient_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON consultant_messages TO syc_app;

ALTER TABLE consultant_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE consultant_messages FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS consultant_messages_patient_access ON consultant_messages;
CREATE POLICY consultant_messages_patient_access ON consultant_messages
  FOR ALL
  USING (
    syc_actor_role() = 'PATIENT'
    AND patient_id = syc_current_patient_id()
  )
  WITH CHECK (
    syc_actor_role() = 'PATIENT'
    AND sender_user_id = syc_actor_user_id()
    AND patient_id = syc_current_patient_id()
  );

DROP POLICY IF EXISTS consultant_messages_guide_access ON consultant_messages;
CREATE POLICY consultant_messages_guide_access ON consultant_messages
  FOR ALL
  USING (
    syc_actor_role() = 'PATIENT_GUIDE'
    AND assignment_id IN (
      SELECT ga.id
      FROM guide_assignments ga
      WHERE ga.guide_id = syc_current_guide_id()
    )
  )
  WITH CHECK (
    syc_actor_role() = 'PATIENT_GUIDE'
    AND sender_user_id = syc_actor_user_id()
    AND assignment_id IN (
      SELECT ga.id
      FROM guide_assignments ga
      WHERE ga.guide_id = syc_current_guide_id()
    )
  );

DROP POLICY IF EXISTS consultant_messages_admin_read ON consultant_messages;
CREATE POLICY consultant_messages_admin_read ON consultant_messages
  FOR SELECT
  USING (syc_actor_role() = 'PLATFORM_ADMIN');

-- 4. Allow assigned PATIENT_GUIDE to read ONLY medical_files explicitly shared_with_consultant = true
DROP POLICY IF EXISTS medical_files_guide_shared_select ON medical_files;
CREATE POLICY medical_files_guide_shared_select ON medical_files
  FOR SELECT
  USING (
    syc_actor_role() = 'PATIENT_GUIDE'
    AND shared_with_consultant = true
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM guide_assignments ga
      WHERE ga.patient_id = medical_files.patient_id
        AND ga.guide_id = syc_current_guide_id()
        AND ga.status = 'ACTIVE'
    )
  );
