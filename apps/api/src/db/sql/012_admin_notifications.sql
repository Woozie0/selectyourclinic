-- =============================================================================
-- SelectYourClinic — Two-Way Admin Notifications (Maker-Checker Alerts)
-- Executed as schema owner `syc_migrator`. Idempotent across re-runs.
-- =============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'admin_notification_type') THEN
    CREATE TYPE admin_notification_type AS ENUM (
      'APPROVAL_REQUESTED',
      'REQUEST_APPROVED',
      'REQUEST_REJECTED'
    );
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS admin_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type admin_notification_type NOT NULL,
  title text NOT NULL,
  message text NOT NULL,
  related_approval_id uuid REFERENCES pending_admin_actions(id) ON DELETE SET NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_notifications_recipient_idx
  ON admin_notifications (recipient_user_id, read_at, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON admin_notifications TO syc_app;
REVOKE DELETE ON admin_notifications FROM syc_app;

ALTER TABLE admin_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_notifications FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS admin_notifications_super_admin_all ON admin_notifications;
CREATE POLICY admin_notifications_super_admin_all
  ON admin_notifications
  FOR ALL
  USING (COALESCE(current_setting('app.actor_role', true), '') = 'SUPER_ADMIN')
  WITH CHECK (COALESCE(current_setting('app.actor_role', true), '') = 'SUPER_ADMIN');

-- Regular admins may ONLY read and mark-read their OWN notifications
DROP POLICY IF EXISTS admin_notifications_own_select ON admin_notifications;
CREATE POLICY admin_notifications_own_select
  ON admin_notifications
  FOR SELECT
  USING (
    syc_actor_role() = 'PLATFORM_ADMIN'
    AND recipient_user_id = syc_actor_user_id()
  );

DROP POLICY IF EXISTS admin_notifications_own_update ON admin_notifications;
CREATE POLICY admin_notifications_own_update
  ON admin_notifications
  FOR UPDATE
  USING (
    syc_actor_role() = 'PLATFORM_ADMIN'
    AND recipient_user_id = syc_actor_user_id()
  )
  WITH CHECK (
    syc_actor_role() = 'PLATFORM_ADMIN'
    AND recipient_user_id = syc_actor_user_id()
  );

-- Regular admins may ONLY insert APPROVAL_REQUESTED alerts (targeted at SUPER_ADMIN)
DROP POLICY IF EXISTS admin_notifications_queue_insert ON admin_notifications;
CREATE POLICY admin_notifications_queue_insert
  ON admin_notifications
  FOR INSERT
  WITH CHECK (
    syc_actor_role() = 'PLATFORM_ADMIN'
    AND type = 'APPROVAL_REQUESTED'
    AND read_at IS NULL
  );
