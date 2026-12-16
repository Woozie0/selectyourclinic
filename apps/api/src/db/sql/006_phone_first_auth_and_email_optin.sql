-- =============================================================================
-- SelectYourClinic — Phase 9 (Étape 1): Phone-First Patient Auth & Email Opt-In
-- Executed as schema owner `syc_migrator`. Idempotent across re-runs.
-- =============================================================================

-- 1. Make email nullable for PATIENT accounts while keeping it strictly mandatory
--    for CLINIC_ADMIN, CLINIC_STAFF, PATIENT_GUIDE, and PLATFORM_ADMIN.
ALTER TABLE users
  ALTER COLUMN email_normalized DROP NOT NULL,
  ALTER COLUMN email_blind_idx DROP NOT NULL;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS phone_blind_idx text;

-- Backfill users.phone_blind_idx from existing patient_profiles where non-conflicting
UPDATE users u
SET phone_blind_idx = pp.phone_blind_idx
FROM patient_profiles pp
WHERE pp.user_id = u.id
  AND u.phone_blind_idx IS NULL
  AND pp.phone_blind_idx IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM users u2
    WHERE u2.phone_blind_idx = pp.phone_blind_idx
      AND u2.id <> u.id
  );

-- Partial unique indexes on email_blind_idx and phone_blind_idx
DROP INDEX IF EXISTS users_email_blind_idx_uq;
CREATE UNIQUE INDEX IF NOT EXISTS users_email_blind_idx_uq
  ON users (email_blind_idx)
  WHERE email_blind_idx IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS users_phone_blind_idx_uq
  ON users (phone_blind_idx)
  WHERE phone_blind_idx IS NOT NULL;

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS users_role_identity_chk;

ALTER TABLE users
  ADD CONSTRAINT users_role_identity_chk
  CHECK (
    (
      role = 'PATIENT'
      AND (phone_blind_idx IS NOT NULL OR email_blind_idx IS NOT NULL)
      AND (
        (email_normalized IS NULL AND email_blind_idx IS NULL)
        OR (email_normalized IS NOT NULL AND email_blind_idx IS NOT NULL)
      )
    )
    OR (
      role <> 'PATIENT'
      AND email_normalized IS NOT NULL
      AND email_blind_idx IS NOT NULL
    )
  );

-- 2. Extend patient_profiles with post-signup email opt-in & prompt dismissal state
ALTER TABLE patient_profiles
  ADD COLUMN IF NOT EXISTS email_notifications_opt_in boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS email_prompt_dismissed_at timestamptz;

DROP INDEX IF EXISTS patient_profiles_phone_blind_idx;
CREATE UNIQUE INDEX IF NOT EXISTS patient_profiles_phone_blind_idx_uq
  ON patient_profiles (phone_blind_idx)
  WHERE phone_blind_idx IS NOT NULL;
