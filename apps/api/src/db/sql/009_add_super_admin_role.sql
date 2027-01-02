-- =============================================================================
-- SelectYourClinic — Add SUPER_ADMIN to user_role enum
-- Executed as schema owner `syc_migrator`. Committed before 010 references it.
-- =============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'user_role'
      AND e.enumlabel = 'SUPER_ADMIN'
  ) THEN
    ALTER TYPE user_role ADD VALUE 'SUPER_ADMIN';
  END IF;
END
$$;
