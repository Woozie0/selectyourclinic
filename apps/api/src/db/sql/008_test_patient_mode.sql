-- =============================================================================
-- 008_test_patient_mode.sql
-- Adds is_test_account flag on users and impersonated_by_admin_id on user_sessions
-- so admins can safely preview the patient app under full FORCE RLS without
-- polluting production clinic queues or analytics.
-- Idempotent across re-runs.
-- =============================================================================

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS is_test_account boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS users_is_test_account_idx
  ON users (is_test_account)
  WHERE is_test_account = true;

ALTER TABLE user_sessions
  ADD COLUMN IF NOT EXISTS impersonated_by_admin_id uuid
    REFERENCES users(id) ON DELETE SET NULL;
