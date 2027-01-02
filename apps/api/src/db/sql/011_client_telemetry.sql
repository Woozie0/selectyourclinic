-- =============================================================================
-- SelectYourClinic — Offline Client IP, Geolocation & Device Telemetry (Admin-Only)
-- Executed as schema owner `syc_migrator`. Idempotent across re-runs.
-- =============================================================================

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS last_ip text,
  ADD COLUMN IF NOT EXISTS last_country text,
  ADD COLUMN IF NOT EXISTS last_region text,
  ADD COLUMN IF NOT EXISTS last_city text,
  ADD COLUMN IF NOT EXISTS last_device_type text,
  ADD COLUMN IF NOT EXISTS last_os text,
  ADD COLUMN IF NOT EXISTS last_browser text,
  ADD COLUMN IF NOT EXISTS last_device_model text,
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
