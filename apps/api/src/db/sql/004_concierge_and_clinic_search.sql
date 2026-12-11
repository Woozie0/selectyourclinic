-- =============================================================================
-- Phase 5.5 Hardening:
-- 1. FORCE RLS on clinic_knowledge_entries (VERIFIED read for PUBLIC_ANON/PATIENT/GUIDE, tenant manage for CLINIC_ADMIN)
-- 2. FORCE RLS on concierge_threads and concierge_turns (strictly patient-owned, ZERO clinic access)
-- 3. Explicit grants to syc_app
-- =============================================================================

GRANT SELECT, INSERT, UPDATE, DELETE ON clinic_knowledge_entries TO syc_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON concierge_threads TO syc_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON concierge_turns TO syc_app;

-- 1. clinic_knowledge_entries
ALTER TABLE clinic_knowledge_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_knowledge_entries FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS clinic_knowledge_admin_all ON clinic_knowledge_entries;
CREATE POLICY clinic_knowledge_admin_all ON clinic_knowledge_entries
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS clinic_knowledge_clinic_admin ON clinic_knowledge_entries;
CREATE POLICY clinic_knowledge_clinic_admin ON clinic_knowledge_entries
  FOR ALL
  USING (
    syc_actor_role() = 'CLINIC_ADMIN'
    AND clinic_id = syc_actor_clinic_id()
  )
  WITH CHECK (
    syc_actor_role() = 'CLINIC_ADMIN'
    AND clinic_id = syc_actor_clinic_id()
  );

DROP POLICY IF EXISTS clinic_knowledge_clinic_staff ON clinic_knowledge_entries;
CREATE POLICY clinic_knowledge_clinic_staff ON clinic_knowledge_entries
  FOR SELECT
  USING (
    syc_actor_role() = 'CLINIC_STAFF'
    AND clinic_id = syc_actor_clinic_id()
  );

DROP POLICY IF EXISTS clinic_knowledge_verified_read ON clinic_knowledge_entries;
CREATE POLICY clinic_knowledge_verified_read ON clinic_knowledge_entries
  FOR SELECT
  USING (
    syc_actor_role() IN ('PUBLIC_ANON', 'PATIENT', 'PATIENT_GUIDE')
    AND syc_is_clinic_verified(clinic_id)
  );

-- 2. concierge_threads (patient-private; never visible to clinics)
ALTER TABLE concierge_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE concierge_threads FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS concierge_threads_admin_all ON concierge_threads;
CREATE POLICY concierge_threads_admin_all ON concierge_threads
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS concierge_threads_patient_own ON concierge_threads;
CREATE POLICY concierge_threads_patient_own ON concierge_threads
  FOR ALL
  USING (
    syc_actor_role() = 'PATIENT'
    AND patient_id = syc_current_patient_id()
  )
  WITH CHECK (
    syc_actor_role() = 'PATIENT'
    AND patient_id = syc_current_patient_id()
  );

-- 3. concierge_turns (patient-private DEK-encrypted history; never visible to clinics)
ALTER TABLE concierge_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE concierge_turns FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS concierge_turns_admin_all ON concierge_turns;
CREATE POLICY concierge_turns_admin_all ON concierge_turns
  FOR ALL
  USING (syc_actor_role() = 'PLATFORM_ADMIN')
  WITH CHECK (syc_actor_role() = 'PLATFORM_ADMIN');

DROP POLICY IF EXISTS concierge_turns_patient_own ON concierge_turns;
CREATE POLICY concierge_turns_patient_own ON concierge_turns
  FOR ALL
  USING (
    syc_actor_role() = 'PATIENT'
    AND patient_id = syc_current_patient_id()
  )
  WITH CHECK (
    syc_actor_role() = 'PATIENT'
    AND patient_id = syc_current_patient_id()
  );
