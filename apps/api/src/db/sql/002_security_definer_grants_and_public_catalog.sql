-- =============================================================================
-- Phase 3 Hardening:
-- 1. REVOKE ALL FROM PUBLIC + explicit GRANT EXECUTE TO syc_app on SECURITY DEFINER helpers
-- 2. Enable FORCE RLS on clinic_accreditations and clinic_media
-- 3. Allow PUBLIC_ANON role to read ONLY VERIFIED clinics/treatments/media (still fail-closed on empty role)
-- =============================================================================

REVOKE ALL ON FUNCTION syc_current_patient_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION syc_current_patient_id() TO syc_app;

REVOKE ALL ON FUNCTION syc_current_guide_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION syc_current_guide_id() TO syc_app;

REVOKE ALL ON FUNCTION syc_has_active_consent(uuid, uuid, consent_purpose) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION syc_has_active_consent(uuid, uuid, consent_purpose) TO syc_app;

REVOKE ALL ON FUNCTION syc_has_any_active_consent(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION syc_has_any_active_consent(uuid, uuid) TO syc_app;

REVOKE ALL ON FUNCTION syc_is_guide_assigned(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION syc_is_guide_assigned(uuid) TO syc_app;

REVOKE ALL ON FUNCTION syc_clinic_has_matched_submission(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION syc_clinic_has_matched_submission(uuid, uuid) TO syc_app;

REVOKE ALL ON FUNCTION syc_is_clinic_verified(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION syc_is_clinic_verified(uuid) TO syc_app;

-- Public catalog read policies (explicit PUBLIC_ANON only, still 0 rows when unset)
DROP POLICY IF EXISTS clinics_verified_read ON clinics;
CREATE POLICY clinics_verified_read ON clinics
  FOR SELECT
  USING (
    syc_actor_role() IN ('PUBLIC_ANON', 'PATIENT', 'PATIENT_GUIDE')
    AND verification_status = 'VERIFIED'
  );

DROP POLICY IF EXISTS clinic_treatments_verified_read ON clinic_treatments;
CREATE POLICY clinic_treatments_verified_read ON clinic_treatments
  FOR SELECT
  USING (
    syc_actor_role() IN ('PUBLIC_ANON', 'PATIENT', 'PATIENT_GUIDE')
    AND is_active = true
    AND syc_is_clinic_verified(clinic_id)
  );

-- Enable FORCE RLS on clinic_accreditations and clinic_media
ALTER TABLE clinic_accreditations ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_accreditations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS clinic_accreditations_admin_all ON clinic_accreditations;
CREATE POLICY clinic_accreditations_admin_all ON clinic_accreditations
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS clinic_accreditations_own_tenant ON clinic_accreditations;
CREATE POLICY clinic_accreditations_own_tenant ON clinic_accreditations
  FOR SELECT
  USING (
    syc_actor_role() IN ('CLINIC_ADMIN', 'CLINIC_STAFF')
    AND clinic_id = syc_actor_clinic_id()
  );

DROP POLICY IF EXISTS clinic_accreditations_verified_read ON clinic_accreditations;
CREATE POLICY clinic_accreditations_verified_read ON clinic_accreditations
  FOR SELECT
  USING (
    syc_actor_role() IN ('PUBLIC_ANON', 'PATIENT', 'PATIENT_GUIDE')
    AND syc_is_clinic_verified(clinic_id)
  );

ALTER TABLE clinic_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_media FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS clinic_media_admin_all ON clinic_media;
CREATE POLICY clinic_media_admin_all ON clinic_media
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS clinic_media_clinic_admin ON clinic_media;
CREATE POLICY clinic_media_clinic_admin ON clinic_media
  FOR ALL
  USING (
    syc_actor_role() = 'CLINIC_ADMIN'
    AND clinic_id = syc_actor_clinic_id()
  )
  WITH CHECK (
    syc_actor_role() = 'CLINIC_ADMIN'
    AND clinic_id = syc_actor_clinic_id()
  );

DROP POLICY IF EXISTS clinic_media_clinic_staff ON clinic_media;
CREATE POLICY clinic_media_clinic_staff ON clinic_media
  FOR SELECT
  USING (
    syc_actor_role() = 'CLINIC_STAFF'
    AND clinic_id = syc_actor_clinic_id()
  );

DROP POLICY IF EXISTS clinic_media_verified_read ON clinic_media;
CREATE POLICY clinic_media_verified_read ON clinic_media
  FOR SELECT
  USING (
    syc_actor_role() IN ('PUBLIC_ANON', 'PATIENT', 'PATIENT_GUIDE')
    AND syc_is_clinic_verified(clinic_id)
  );
