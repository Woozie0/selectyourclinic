-- =============================================================================
-- Phase 4: FORCE RLS on clinic_offers & messages, guide_assignments patient insert,
-- and SECURITY DEFINER helper for active visibility boosts during matching.
-- =============================================================================

CREATE OR REPLACE FUNCTION syc_clinic_can_access_match(
  p_match_id uuid,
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
    WHERE id = p_match_id
      AND clinic_id = p_clinic_id
      AND state IN ('MATCHED', 'OFFER_SENT', 'CONSULTATION_BOOKED')
  );
$$;

REVOKE ALL ON FUNCTION syc_clinic_can_access_match(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION syc_clinic_can_access_match(uuid, uuid) TO syc_app;

CREATE OR REPLACE FUNCTION syc_active_boosts_for_matching()
RETURNS TABLE (
  boost_id uuid,
  clinic_id uuid,
  target_treatment_id uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT id, clinic_id, target_treatment_id
  FROM visibility_boosts
  WHERE is_active = true
    AND starts_at <= NOW()
    AND ends_at >= NOW();
$$;

REVOKE ALL ON FUNCTION syc_active_boosts_for_matching() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION syc_active_boosts_for_matching() TO syc_app;

-- Allow PATIENT matching context (and syc_active_boosts_for_matching under FORCE RLS)
-- to see ONLY currently active boost windows
DROP POLICY IF EXISTS visibility_boosts_patient_active_select ON visibility_boosts;
CREATE POLICY visibility_boosts_patient_active_select ON visibility_boosts
  FOR SELECT
  USING (
    syc_actor_role() = 'PATIENT'
    AND is_active = true
    AND starts_at <= NOW()
    AND ends_at >= NOW()
  );

-- Allow CLINIC_* on an active MATCHED/OFFER_SENT/CONSULTATION_BOOKED match
-- to unwrap the patient DEK strictly for encrypted messaging (without exposing patient_profiles/medical_files)
DROP POLICY IF EXISTS patient_data_keys_clinic_matched ON patient_data_keys;
CREATE POLICY patient_data_keys_clinic_matched ON patient_data_keys
  FOR SELECT
  USING (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND EXISTS (
      SELECT 1
      FROM matches m
      WHERE m.patient_id = patient_data_keys.patient_id
        AND m.clinic_id = syc_actor_clinic_id()
        AND m.state IN ('MATCHED', 'OFFER_SENT', 'CONSULTATION_BOOKED')
    )
  );

-- Allow PATIENT to insert guide assignment request
DROP POLICY IF EXISTS guide_assignments_patient_insert ON guide_assignments;
CREATE POLICY guide_assignments_patient_insert ON guide_assignments
  FOR INSERT
  WITH CHECK (
    syc_actor_role() = 'PATIENT'
    AND patient_id = syc_current_patient_id()
  );

-- Enable FORCE RLS on clinic_offers
ALTER TABLE clinic_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_offers FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS clinic_offers_admin_all ON clinic_offers;
CREATE POLICY clinic_offers_admin_all ON clinic_offers
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS clinic_offers_patient_select ON clinic_offers;
CREATE POLICY clinic_offers_patient_select ON clinic_offers
  FOR SELECT
  USING (
    syc_actor_role() = 'PATIENT'
    AND patient_id = syc_current_patient_id()
  );

DROP POLICY IF EXISTS clinic_offers_clinic_all ON clinic_offers;
CREATE POLICY clinic_offers_clinic_all ON clinic_offers
  FOR ALL
  USING (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND clinic_id = syc_actor_clinic_id()
    AND syc_clinic_can_access_match(match_id, syc_actor_clinic_id())
  )
  WITH CHECK (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND clinic_id = syc_actor_clinic_id()
    AND syc_clinic_can_access_match(match_id, syc_actor_clinic_id())
  );

DROP POLICY IF EXISTS clinic_offers_guide_select ON clinic_offers;
CREATE POLICY clinic_offers_guide_select ON clinic_offers
  FOR SELECT
  USING (
    syc_actor_role() = 'PATIENT_GUIDE'
    AND syc_is_guide_assigned(patient_id)
  );

-- Enable FORCE RLS on messages
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS messages_admin_all ON messages;
CREATE POLICY messages_admin_all ON messages
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS messages_patient_all ON messages;
CREATE POLICY messages_patient_all ON messages
  FOR ALL
  USING (
    syc_actor_role() = 'PATIENT'
    AND patient_id = syc_current_patient_id()
  )
  WITH CHECK (
    syc_actor_role() = 'PATIENT'
    AND patient_id = syc_current_patient_id()
  );

DROP POLICY IF EXISTS messages_clinic_all ON messages;
CREATE POLICY messages_clinic_all ON messages
  FOR ALL
  USING (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND clinic_id = syc_actor_clinic_id()
    AND syc_clinic_can_access_match(match_id, syc_actor_clinic_id())
  )
  WITH CHECK (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND clinic_id = syc_actor_clinic_id()
    AND syc_clinic_can_access_match(match_id, syc_actor_clinic_id())
  );

DROP POLICY IF EXISTS messages_guide_all ON messages;
CREATE POLICY messages_guide_all ON messages
  FOR ALL
  USING (
    syc_actor_role() = 'PATIENT_GUIDE'
    AND syc_is_guide_assigned(patient_id)
  )
  WITH CHECK (
    syc_actor_role() = 'PATIENT_GUIDE'
    AND syc_is_guide_assigned(patient_id)
  );
