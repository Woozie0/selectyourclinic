import pg from "pg";
import { getEnv } from "../../src/config/env.js";

const PROTECTED_SEED_EMAILS = [
  "admin@selectyourclinic.local",
  "elif@selectyourclinic.local",
  "admin@clinic-alder.local",
  "admin@clinic-birch.local",
  "admin@clinic-cedar.local",
  "admin@hospitadent.local",
  "staff@hospitadent.local",
  "lukas.weber@patient.local",
  "claire.moreau@patient.local",
  "sofia.benali@patient.local",
];

/**
 * Automated post-test hygiene helper (strictly non-production).
 * Cleans up ephemeral synthetic clinics (`b2b-test-%`, `concurrency-clinic-%`, `phase6-test-%`)
 * and temporary test users created during integration tests so the local catalog stays at the
 * exact 12 seeded verified clinics.
 */
export async function cleanupSyntheticTestFixtures(options?: {
  extraUserIds?: string[];
  extraClinicIds?: string[];
  resetTotpForSeededUsers?: boolean;
}): Promise<void> {
  const env = getEnv();
  if (env.NODE_ENV === "production") {
    throw new Error("Refusing to run test fixture cleanup in production");
  }

  const pool = new pg.Pool({ connectionString: env.DATABASE_MIGRATOR_URL });
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)",
    );

    // 1. Identify synthetic test clinics by slug pattern + explicit IDs (never seeded 12)
    const clinicQuery = await client.query<{ id: string }>(
      `
      SELECT id
      FROM clinics
      WHERE (slug LIKE 'b2b-test-%'
         OR slug LIKE 'concurrency-clinic-%'
         OR slug LIKE 'phase6-test-%'
         OR id = ANY($1::uuid[]))
        AND id::text NOT LIKE '40000000-0000-4000-8000-0000000000__'
      `,
      [options?.extraClinicIds ?? []],
    );
    const syntheticClinicIds = clinicQuery.rows.map((r) => r.id);

    if (syntheticClinicIds.length > 0) {
      // credit_ledger has ON DELETE RESTRICT + append-only trigger + FORCE RLS without DELETE policy;
      // clean synthetic ledger rows atomically inside this test-only transaction (rolled back on any error).
      await client.query(
        "ALTER TABLE credit_ledger DISABLE ROW LEVEL SECURITY",
      );
      await client.query(
        "ALTER TABLE credit_ledger DISABLE TRIGGER trg_credit_ledger_immutable",
      );
      try {
        await client.query(
          "DELETE FROM credit_ledger WHERE clinic_id = ANY($1::uuid[])",
          [syntheticClinicIds],
        );
      } finally {
        await client.query(
          "ALTER TABLE credit_ledger ENABLE TRIGGER trg_credit_ledger_immutable",
        );
        await client.query(
          "ALTER TABLE credit_ledger ENABLE ROW LEVEL SECURITY",
        );
      }

      await client.query(
        "DELETE FROM clinic_offers WHERE clinic_id = ANY($1::uuid[])",
        [syntheticClinicIds],
      );
      await client.query(
        "DELETE FROM messages WHERE clinic_id = ANY($1::uuid[])",
        [syntheticClinicIds],
      );
      await client.query(
        "DELETE FROM matches WHERE clinic_id = ANY($1::uuid[])",
        [syntheticClinicIds],
      );
      await client.query(
        "DELETE FROM clinics WHERE id = ANY($1::uuid[])",
        [syntheticClinicIds],
      );
    }

    // 2. Clean temporary test users outside the canonical seeded accounts
    const userQuery = await client.query<{ id: string }>(
      `
      SELECT id
      FROM users
      WHERE (email_normalized IS NULL OR NOT (email_normalized = ANY($1::text[])))
        AND (
          id = ANY($2::uuid[])
          OR email_normalized IS NULL
          OR email_normalized LIKE '%@patient-test.local'
          OR email_normalized LIKE '%@patient.local'
          OR email_normalized LIKE '%@clinic.local'
          OR email_normalized LIKE 'erased-%@anonymized.local'
          OR email_normalized LIKE 'concierge-%@example.test'
          OR email_normalized LIKE 'qa-%@example.test'
        )
      `,
      [PROTECTED_SEED_EMAILS, options?.extraUserIds ?? []],
    );
    const ephemeralUserIds = userQuery.rows.map((r) => r.id);
    if (ephemeralUserIds.length > 0) {
      await client.query(
        `
        DELETE FROM qualification_submissions
        WHERE patient_id IN (SELECT id FROM patient_profiles WHERE user_id = ANY($1::uuid[]))
        `,
        [ephemeralUserIds],
      );
      await client.query(
        `
        DELETE FROM clinic_offers
        WHERE sent_by_user_id = ANY($1::uuid[])
           OR patient_id IN (SELECT id FROM patient_profiles WHERE user_id = ANY($1::uuid[]))
        `,
        [ephemeralUserIds],
      );
      await client.query(
        `
        DELETE FROM messages
        WHERE sender_user_id = ANY($1::uuid[])
           OR patient_id IN (SELECT id FROM patient_profiles WHERE user_id = ANY($1::uuid[]))
        `,
        [ephemeralUserIds],
      );
      await client.query(
        `
        DELETE FROM matches
        WHERE patient_id IN (SELECT id FROM patient_profiles WHERE user_id = ANY($1::uuid[]))
        `,
        [ephemeralUserIds],
      );
      await client.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [
        ephemeralUserIds,
      ]);
    }

    if (options?.resetTotpForSeededUsers) {
      await client.query(
        `
        DELETE FROM user_totp_secrets
        WHERE user_id IN (
          SELECT id FROM users WHERE email_normalized = ANY($1::text[])
        )
        `,
        [PROTECTED_SEED_EMAILS],
      );
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}
