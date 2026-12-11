-- =============================================================================
-- SelectYourClinic — PostgreSQL Triggers (Append-Only) & FORCE RLS Policies
-- Executed as schema owner `syc_migrator`. Idempotent across re-runs.
-- =============================================================================

-- 1. Append-only immutability trigger
CREATE OR REPLACE FUNCTION prevent_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Table "%" is append-only; % operations are strictly forbidden', TG_TABLE_NAME, TG_OP
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_credit_ledger_immutable ON credit_ledger;
CREATE TRIGGER trg_credit_ledger_immutable
  BEFORE UPDATE OR DELETE ON credit_ledger
  FOR EACH ROW EXECUTE FUNCTION prevent_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_mutation();

REVOKE UPDATE, DELETE ON credit_ledger FROM syc_app;
REVOKE UPDATE, DELETE ON audit_logs FROM syc_app;

-- =============================================================================
-- 2. Session context & SECURITY DEFINER helpers (prevent RLS cross-table recursion)
-- =============================================================================

CREATE OR REPLACE FUNCTION syc_actor_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION syc_actor_role()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_role', true), '');
$$;

CREATE OR REPLACE FUNCTION syc_actor_clinic_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_clinic_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION syc_current_patient_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT id FROM patient_profiles WHERE user_id = syc_actor_user_id() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION syc_current_guide_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT id FROM patient_guides WHERE user_id = syc_actor_user_id() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION syc_has_active_consent(
  p_patient_id uuid,
  p_clinic_id uuid,
  p_purpose consent_purpose
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM patient_consents
    WHERE patient_id = p_patient_id
      AND clinic_id = p_clinic_id
      AND purpose = p_purpose
      AND revoked_at IS NULL
  );
$$;

CREATE OR REPLACE FUNCTION syc_has_any_active_consent(
  p_patient_id uuid,
  p_clinic_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM patient_consents
    WHERE patient_id = p_patient_id
      AND clinic_id = p_clinic_id
      AND revoked_at IS NULL
  );
$$;

CREATE OR REPLACE FUNCTION syc_is_guide_assigned(p_patient_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM guide_assignments
    WHERE patient_id = p_patient_id
      AND guide_id = syc_current_guide_id()
      AND status = 'ACTIVE'
  );
$$;

CREATE OR REPLACE FUNCTION syc_clinic_has_matched_submission(
  p_qualification_id uuid,
  p_clinic_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM matches
    WHERE qualification_id = p_qualification_id
      AND clinic_id = p_clinic_id
      AND state IN ('MATCHED', 'OFFER_SENT', 'CONSULTATION_BOOKED')
  );
$$;

CREATE OR REPLACE FUNCTION syc_is_clinic_verified(p_clinic_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM clinics
    WHERE id = p_clinic_id
      AND verification_status = 'VERIFIED'
  );
$$;

-- =============================================================================
-- 3. Enable & FORCE Row-Level Security (Fail-Closed by default)
-- =============================================================================

ALTER TABLE patient_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_profiles FORCE ROW LEVEL SECURITY;

ALTER TABLE patient_data_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_data_keys FORCE ROW LEVEL SECURITY;

ALTER TABLE qualification_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE qualification_submissions FORCE ROW LEVEL SECURITY;

ALTER TABLE clinics ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinics FORCE ROW LEVEL SECURITY;

ALTER TABLE clinic_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_members FORCE ROW LEVEL SECURITY;

ALTER TABLE clinic_treatments ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_treatments FORCE ROW LEVEL SECURITY;

ALTER TABLE matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE matches FORCE ROW LEVEL SECURITY;

ALTER TABLE patient_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_consents FORCE ROW LEVEL SECURITY;

ALTER TABLE medical_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE medical_files FORCE ROW LEVEL SECURITY;

ALTER TABLE clinic_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_subscriptions FORCE ROW LEVEL SECURITY;

ALTER TABLE credit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_ledger FORCE ROW LEVEL SECURITY;

ALTER TABLE visibility_boosts ENABLE ROW LEVEL SECURITY;
ALTER TABLE visibility_boosts FORCE ROW LEVEL SECURITY;

ALTER TABLE guide_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE guide_assignments FORCE ROW LEVEL SECURITY;

-- =============================================================================
-- 4. RLS Policies
-- =============================================================================

-- patient_profiles
DROP POLICY IF EXISTS patient_profiles_admin_all ON patient_profiles;
CREATE POLICY patient_profiles_admin_all ON patient_profiles
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS patient_profiles_self ON patient_profiles;
CREATE POLICY patient_profiles_self ON patient_profiles
  FOR ALL
  USING (syc_actor_role() = 'PATIENT' AND user_id = syc_actor_user_id())
  WITH CHECK (syc_actor_role() = 'PATIENT' AND user_id = syc_actor_user_id());

DROP POLICY IF EXISTS patient_profiles_clinic_consented ON patient_profiles;
CREATE POLICY patient_profiles_clinic_consented ON patient_profiles
  FOR SELECT
  USING (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND syc_has_any_active_consent(id, syc_actor_clinic_id())
  );

DROP POLICY IF EXISTS patient_profiles_guide_assigned ON patient_profiles;
CREATE POLICY patient_profiles_guide_assigned ON patient_profiles
  FOR SELECT
  USING (
    syc_actor_role() = 'PATIENT_GUIDE'
    AND syc_is_guide_assigned(id)
  );

-- patient_data_keys
DROP POLICY IF EXISTS patient_data_keys_admin_all ON patient_data_keys;
CREATE POLICY patient_data_keys_admin_all ON patient_data_keys
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS patient_data_keys_self ON patient_data_keys;
CREATE POLICY patient_data_keys_self ON patient_data_keys
  FOR ALL
  USING (syc_actor_role() = 'PATIENT' AND patient_id = syc_current_patient_id())
  WITH CHECK (syc_actor_role() = 'PATIENT' AND patient_id = syc_current_patient_id());

DROP POLICY IF EXISTS patient_data_keys_clinic_consented ON patient_data_keys;
CREATE POLICY patient_data_keys_clinic_consented ON patient_data_keys
  FOR SELECT
  USING (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND syc_has_any_active_consent(patient_id, syc_actor_clinic_id())
  );

DROP POLICY IF EXISTS patient_data_keys_guide_assigned ON patient_data_keys;
CREATE POLICY patient_data_keys_guide_assigned ON patient_data_keys
  FOR SELECT
  USING (
    syc_actor_role() = 'PATIENT_GUIDE'
    AND syc_is_guide_assigned(patient_id)
  );

-- qualification_submissions
DROP POLICY IF EXISTS qualification_admin_all ON qualification_submissions;
CREATE POLICY qualification_admin_all ON qualification_submissions
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS qualification_patient_self ON qualification_submissions;
CREATE POLICY qualification_patient_self ON qualification_submissions
  FOR ALL
  USING (syc_actor_role() = 'PATIENT' AND patient_id = syc_current_patient_id())
  WITH CHECK (syc_actor_role() = 'PATIENT' AND patient_id = syc_current_patient_id());

DROP POLICY IF EXISTS qualification_clinic_matched ON qualification_submissions;
CREATE POLICY qualification_clinic_matched ON qualification_submissions
  FOR SELECT
  USING (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND syc_clinic_has_matched_submission(id, syc_actor_clinic_id())
  );

DROP POLICY IF EXISTS qualification_guide_assigned ON qualification_submissions;
CREATE POLICY qualification_guide_assigned ON qualification_submissions
  FOR SELECT
  USING (
    syc_actor_role() = 'PATIENT_GUIDE'
    AND syc_is_guide_assigned(patient_id)
  );

-- clinics
DROP POLICY IF EXISTS clinics_admin_all ON clinics;
CREATE POLICY clinics_admin_all ON clinics
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS clinics_own_tenant ON clinics;
CREATE POLICY clinics_own_tenant ON clinics
  FOR SELECT
  USING (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND id = syc_actor_clinic_id()
  );

DROP POLICY IF EXISTS clinics_own_tenant_update ON clinics;
CREATE POLICY clinics_own_tenant_update ON clinics
  FOR UPDATE
  USING (syc_actor_role() = 'CLINIC_ADMIN' AND id = syc_actor_clinic_id())
  WITH CHECK (syc_actor_role() = 'CLINIC_ADMIN' AND id = syc_actor_clinic_id());

DROP POLICY IF EXISTS clinics_verified_read ON clinics;
CREATE POLICY clinics_verified_read ON clinics
  FOR SELECT
  USING (
    syc_actor_role() IN ('PATIENT', 'PATIENT_GUIDE')
    AND verification_status = 'VERIFIED'
  );

-- clinic_members
DROP POLICY IF EXISTS clinic_members_admin_all ON clinic_members;
CREATE POLICY clinic_members_admin_all ON clinic_members
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS clinic_members_clinic_admin ON clinic_members;
CREATE POLICY clinic_members_clinic_admin ON clinic_members
  FOR ALL
  USING (
    syc_actor_role() = 'CLINIC_ADMIN'
    AND clinic_id = syc_actor_clinic_id()
  )
  WITH CHECK (
    syc_actor_role() = 'CLINIC_ADMIN'
    AND clinic_id = syc_actor_clinic_id()
  );

DROP POLICY IF EXISTS clinic_members_clinic_staff_select ON clinic_members;
CREATE POLICY clinic_members_clinic_staff_select ON clinic_members
  FOR SELECT
  USING (
    syc_actor_role() = 'CLINIC_STAFF'
    AND clinic_id = syc_actor_clinic_id()
  );

-- clinic_treatments
DROP POLICY IF EXISTS clinic_treatments_admin_all ON clinic_treatments;
CREATE POLICY clinic_treatments_admin_all ON clinic_treatments
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS clinic_treatments_clinic_admin ON clinic_treatments;
CREATE POLICY clinic_treatments_clinic_admin ON clinic_treatments
  FOR ALL
  USING (
    syc_actor_role() = 'CLINIC_ADMIN'
    AND clinic_id = syc_actor_clinic_id()
  )
  WITH CHECK (
    syc_actor_role() = 'CLINIC_ADMIN'
    AND clinic_id = syc_actor_clinic_id()
  );

DROP POLICY IF EXISTS clinic_treatments_clinic_staff_select ON clinic_treatments;
CREATE POLICY clinic_treatments_clinic_staff_select ON clinic_treatments
  FOR SELECT
  USING (
    syc_actor_role() = 'CLINIC_STAFF'
    AND clinic_id = syc_actor_clinic_id()
  );

DROP POLICY IF EXISTS clinic_treatments_verified_read ON clinic_treatments;
CREATE POLICY clinic_treatments_verified_read ON clinic_treatments
  FOR SELECT
  USING (
    syc_actor_role() IN ('PATIENT', 'PATIENT_GUIDE')
    AND is_active = true
    AND syc_is_clinic_verified(clinic_id)
  );

-- matches
DROP POLICY IF EXISTS matches_admin_all ON matches;
CREATE POLICY matches_admin_all ON matches
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS matches_patient_self ON matches;
CREATE POLICY matches_patient_self ON matches
  FOR ALL
  USING (syc_actor_role() = 'PATIENT' AND patient_id = syc_current_patient_id())
  WITH CHECK (syc_actor_role() = 'PATIENT' AND patient_id = syc_current_patient_id());

DROP POLICY IF EXISTS matches_clinic_select ON matches;
CREATE POLICY matches_clinic_select ON matches
  FOR SELECT
  USING (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND clinic_id = syc_actor_clinic_id()
    AND state IN ('MATCHED', 'OFFER_SENT', 'CONSULTATION_BOOKED')
  );

DROP POLICY IF EXISTS matches_clinic_update ON matches;
CREATE POLICY matches_clinic_update ON matches
  FOR UPDATE
  USING (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND clinic_id = syc_actor_clinic_id()
    AND state IN ('MATCHED', 'OFFER_SENT', 'CONSULTATION_BOOKED')
  )
  WITH CHECK (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND clinic_id = syc_actor_clinic_id()
    AND state IN ('MATCHED', 'OFFER_SENT', 'CONSULTATION_BOOKED')
  );

DROP POLICY IF EXISTS matches_guide_assigned ON matches;
CREATE POLICY matches_guide_assigned ON matches
  FOR SELECT
  USING (
    syc_actor_role() = 'PATIENT_GUIDE'
    AND syc_is_guide_assigned(patient_id)
  );

-- patient_consents
DROP POLICY IF EXISTS patient_consents_admin_all ON patient_consents;
CREATE POLICY patient_consents_admin_all ON patient_consents
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS patient_consents_patient_self ON patient_consents;
CREATE POLICY patient_consents_patient_self ON patient_consents
  FOR ALL
  USING (syc_actor_role() = 'PATIENT' AND patient_id = syc_current_patient_id())
  WITH CHECK (syc_actor_role() = 'PATIENT' AND patient_id = syc_current_patient_id());

DROP POLICY IF EXISTS patient_consents_clinic_select ON patient_consents;
CREATE POLICY patient_consents_clinic_select ON patient_consents
  FOR SELECT
  USING (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND clinic_id = syc_actor_clinic_id()
  );

DROP POLICY IF EXISTS patient_consents_guide_select ON patient_consents;
CREATE POLICY patient_consents_guide_select ON patient_consents
  FOR SELECT
  USING (
    syc_actor_role() = 'PATIENT_GUIDE'
    AND syc_is_guide_assigned(patient_id)
  );

-- medical_files
DROP POLICY IF EXISTS medical_files_admin_all ON medical_files;
CREATE POLICY medical_files_admin_all ON medical_files
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS medical_files_patient_self ON medical_files;
CREATE POLICY medical_files_patient_self ON medical_files
  FOR ALL
  USING (syc_actor_role() = 'PATIENT' AND patient_id = syc_current_patient_id())
  WITH CHECK (syc_actor_role() = 'PATIENT' AND patient_id = syc_current_patient_id());

DROP POLICY IF EXISTS medical_files_clinic_consented ON medical_files;
CREATE POLICY medical_files_clinic_consented ON medical_files
  FOR SELECT
  USING (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND deleted_at IS NULL
    AND syc_has_active_consent(patient_id, syc_actor_clinic_id(), 'MEDICAL_FILE_ACCESS')
  );

DROP POLICY IF EXISTS medical_files_guide_assigned ON medical_files;
CREATE POLICY medical_files_guide_assigned ON medical_files
  FOR SELECT
  USING (
    syc_actor_role() = 'PATIENT_GUIDE'
    AND deleted_at IS NULL
    AND syc_is_guide_assigned(patient_id)
  );

-- clinic_subscriptions
DROP POLICY IF EXISTS clinic_subscriptions_admin_all ON clinic_subscriptions;
CREATE POLICY clinic_subscriptions_admin_all ON clinic_subscriptions
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS clinic_subscriptions_clinic_admin ON clinic_subscriptions;
CREATE POLICY clinic_subscriptions_clinic_admin ON clinic_subscriptions
  FOR ALL
  USING (
    syc_actor_role() = 'CLINIC_ADMIN'
    AND clinic_id = syc_actor_clinic_id()
  )
  WITH CHECK (
    syc_actor_role() = 'CLINIC_ADMIN'
    AND clinic_id = syc_actor_clinic_id()
  );

DROP POLICY IF EXISTS clinic_subscriptions_clinic_staff ON clinic_subscriptions;
CREATE POLICY clinic_subscriptions_clinic_staff ON clinic_subscriptions
  FOR SELECT
  USING (
    syc_actor_role() = 'CLINIC_STAFF'
    AND clinic_id = syc_actor_clinic_id()
  );

-- credit_ledger
DROP POLICY IF EXISTS credit_ledger_admin_select ON credit_ledger;
CREATE POLICY credit_ledger_admin_select ON credit_ledger
  FOR SELECT
  USING (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS credit_ledger_admin_insert ON credit_ledger;
CREATE POLICY credit_ledger_admin_insert ON credit_ledger
  FOR INSERT
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS credit_ledger_clinic_select ON credit_ledger;
CREATE POLICY credit_ledger_clinic_select ON credit_ledger
  FOR SELECT
  USING (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND clinic_id = syc_actor_clinic_id()
  );

DROP POLICY IF EXISTS credit_ledger_clinic_insert ON credit_ledger;
CREATE POLICY credit_ledger_clinic_insert ON credit_ledger
  FOR INSERT
  WITH CHECK (
    syc_actor_role() = 'CLINIC_ADMIN'
    AND clinic_id = syc_actor_clinic_id()
  );

-- visibility_boosts
DROP POLICY IF EXISTS visibility_boosts_admin_all ON visibility_boosts;
CREATE POLICY visibility_boosts_admin_all ON visibility_boosts
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS visibility_boosts_clinic_admin ON visibility_boosts;
CREATE POLICY visibility_boosts_clinic_admin ON visibility_boosts
  FOR ALL
  USING (
    syc_actor_role() = 'CLINIC_ADMIN'
    AND clinic_id = syc_actor_clinic_id()
  )
  WITH CHECK (
    syc_actor_role() = 'CLINIC_ADMIN'
    AND clinic_id = syc_actor_clinic_id()
  );

DROP POLICY IF EXISTS visibility_boosts_clinic_staff ON visibility_boosts;
CREATE POLICY visibility_boosts_clinic_staff ON visibility_boosts
  FOR SELECT
  USING (
    syc_actor_role() = 'CLINIC_STAFF'
    AND clinic_id = syc_actor_clinic_id()
  );

-- guide_assignments
DROP POLICY IF EXISTS guide_assignments_admin_all ON guide_assignments;
CREATE POLICY guide_assignments_admin_all ON guide_assignments
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS guide_assignments_patient_select ON guide_assignments;
CREATE POLICY guide_assignments_patient_select ON guide_assignments
  FOR SELECT
  USING (
    syc_actor_role() = 'PATIENT'
    AND patient_id = syc_current_patient_id()
  );

DROP POLICY IF EXISTS guide_assignments_guide_own ON guide_assignments;
CREATE POLICY guide_assignments_guide_own ON guide_assignments
  FOR ALL
  USING (
    syc_actor_role() = 'PATIENT_GUIDE'
    AND guide_id = syc_current_guide_id()
  )
  WITH CHECK (
    syc_actor_role() = 'PATIENT_GUIDE'
    AND guide_id = syc_current_guide_id()
  );
