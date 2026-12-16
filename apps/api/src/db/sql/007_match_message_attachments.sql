-- =============================================================================
-- SelectYourClinic — Phase 9 (Étape 3): Secure Medical Photo Attachments in Match Chat
-- Executed as schema owner `syc_migrator`. Idempotent across re-runs.
-- =============================================================================

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS attached_medical_file_id uuid REFERENCES medical_files(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS messages_attached_file_idx
  ON messages (attached_medical_file_id)
  WHERE attached_medical_file_id IS NOT NULL;
