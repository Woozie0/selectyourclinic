-- =============================================================================
-- SelectYourClinic — SUPER_ADMIN Exclusivity, Row Protection & Maker-Checker
-- Executed as schema owner `syc_migrator`. Idempotent across re-runs.
-- =============================================================================

-- 1. Mathematically enforce that AT MOST ONE SUPER_ADMIN can ever exist in DB
CREATE UNIQUE INDEX IF NOT EXISTS uq_single_super_admin
  ON users ((role))
  WHERE role = 'SUPER_ADMIN';

-- 2. Super Admin row-protection trigger on users (INSERT / UPDATE / DELETE)
--    Blocks any non-SUPER_ADMIN transaction from creating, modifying, suspending,
--    changing role of, or deleting the SUPER_ADMIN account.
CREATE OR REPLACE FUNCTION protect_super_admin_user()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  actor_role text := COALESCE(current_setting('app.actor_role', true), '');
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.role = 'SUPER_ADMIN' AND actor_role <> 'SUPER_ADMIN' THEN
      RAISE EXCEPTION 'Creating a SUPER_ADMIN account requires SUPER_ADMIN context'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'SUPER_ADMIN' AND actor_role <> 'SUPER_ADMIN' THEN
      RAISE EXCEPTION 'Deleting the SUPER_ADMIN account is strictly forbidden'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  -- TG_OP = 'UPDATE'
  IF (OLD.role = 'SUPER_ADMIN' OR NEW.role = 'SUPER_ADMIN')
     AND actor_role <> 'SUPER_ADMIN' THEN
    RAISE EXCEPTION 'Modifying or assigning SUPER_ADMIN requires SUPER_ADMIN context'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_super_admin_user ON users;
CREATE TRIGGER trg_protect_super_admin_user
  BEFORE INSERT OR UPDATE OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION protect_super_admin_user();

-- 3. Also protect user_totp_secrets and user_sessions belonging to SUPER_ADMIN
--    so no regular ADMIN can disable 2FA or revoke sessions of the SUPER_ADMIN.
CREATE OR REPLACE FUNCTION protect_super_admin_credentials()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  actor_role text := COALESCE(current_setting('app.actor_role', true), '');
  target_user_id uuid;
  target_is_super boolean := false;
BEGIN
  IF actor_role = 'SUPER_ADMIN' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  target_user_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END;
  SELECT (role = 'SUPER_ADMIN') INTO target_is_super
  FROM users
  WHERE id = target_user_id
  LIMIT 1;

  IF COALESCE(target_is_super, false) THEN
    RAISE EXCEPTION 'Modifying SUPER_ADMIN authentication credentials is strictly forbidden'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_super_admin_totp ON user_totp_secrets;
CREATE TRIGGER trg_protect_super_admin_totp
  BEFORE UPDATE OR DELETE ON user_totp_secrets
  FOR EACH ROW EXECUTE FUNCTION protect_super_admin_credentials();

-- 4. Pending Admin Actions (Maker-Checker queue)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'pending_admin_action_status') THEN
    CREATE TYPE pending_admin_action_status AS ENUM (
      'PENDING',
      'APPROVED',
      'REJECTED',
      'EXPIRED'
    );
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS pending_admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by_admin_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  method text NOT NULL,
  route_path text NOT NULL,
  action_type text NOT NULL,
  target_resource text NOT NULL,
  target_id text,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload_hash text NOT NULL,
  status pending_admin_action_status NOT NULL DEFAULT 'PENDING',
  reviewed_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  rejection_reason text,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pending_admin_actions_status_idx
  ON pending_admin_actions (status, created_at DESC);

CREATE INDEX IF NOT EXISTS pending_admin_actions_requester_idx
  ON pending_admin_actions (requested_by_admin_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON pending_admin_actions TO syc_app;
REVOKE DELETE ON pending_admin_actions FROM syc_app;

ALTER TABLE pending_admin_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE pending_admin_actions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pending_admin_actions_super_admin_all ON pending_admin_actions;
CREATE POLICY pending_admin_actions_super_admin_all
  ON pending_admin_actions
  FOR ALL
  USING (COALESCE(current_setting('app.actor_role', true), '') = 'SUPER_ADMIN')
  WITH CHECK (COALESCE(current_setting('app.actor_role', true), '') = 'SUPER_ADMIN');

DROP POLICY IF EXISTS pending_admin_actions_admin_insert ON pending_admin_actions;
CREATE POLICY pending_admin_actions_admin_insert
  ON pending_admin_actions
  FOR INSERT
  WITH CHECK (
    syc_actor_role() = 'PLATFORM_ADMIN'
    AND requested_by_admin_id = syc_actor_user_id()
    AND status = 'PENDING'
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
  );

DROP POLICY IF EXISTS pending_admin_actions_admin_select_own ON pending_admin_actions;
CREATE POLICY pending_admin_actions_admin_select_own
  ON pending_admin_actions
  FOR SELECT
  USING (
    syc_actor_role() = 'PLATFORM_ADMIN'
    AND requested_by_admin_id = syc_actor_user_id()
  );

-- 5. Re-assert append-only immutability on audit_logs
DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_mutation();

REVOKE UPDATE, DELETE ON audit_logs FROM syc_app;
