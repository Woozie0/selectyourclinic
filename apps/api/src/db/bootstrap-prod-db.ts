import { randomBytes } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { runMigrations } from "./migrate.js";
import { assertUnprivilegedDbConnection } from "./client.js";
import {
  b2bPlans,
  clinicAccreditations,
  clinicKnowledgeEntries,
  clinicMedia,
  clinics,
  clinicTreatments,
  patientGuides,
  treatments,
  users,
} from "./schema.js";
import {
  SEED_IDS as IDS,
  VERIFIED_PARTNER_CLINICS,
} from "./seed-clinics-catalog.js";
import { hashPassword } from "../security/auth/password.js";
import { computeBlindIndex } from "../security/crypto/index.js";

function escapeSqlLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

function withCredentials(
  baseUrl: string,
  username: string,
  password: string,
): string {
  const parsed = new URL(baseUrl);
  parsed.username = encodeURIComponent(username);
  parsed.password = encodeURIComponent(password);
  return parsed.toString();
}

async function bootstrapRoles(
  adminUrl: string,
  migratorPassword: string,
  appPassword: string,
): Promise<void> {
  const parsed = new URL(adminUrl);
  const dbName = parsed.pathname.replace(/^\//, "") || "railway";
  const adminPool = new Pool({ connectionString: adminUrl });

  try {
    console.log(`[bootstrap-prod-db] Connecting as admin to database "${dbName}"...`);

    await adminPool.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm;`);
    await adminPool.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`);

    const migPassSql = escapeSqlLiteral(migratorPassword);
    const appPassSql = escapeSqlLiteral(appPassword);
    const dbIdent = `"${dbName.replace(/"/g, '""')}"`;

    await adminPool.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'syc_migrator') THEN
          CREATE ROLE syc_migrator LOGIN PASSWORD '${migPassSql}' NOCREATEDB NOCREATEROLE;
        ELSE
          ALTER ROLE syc_migrator WITH LOGIN PASSWORD '${migPassSql}' NOCREATEDB NOCREATEROLE;
        END IF;

        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'syc_app') THEN
          CREATE ROLE syc_app LOGIN PASSWORD '${appPassSql}' NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;
        ELSE
          ALTER ROLE syc_app WITH LOGIN PASSWORD '${appPassSql}' NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;
        END IF;
      END
      $$;
    `);

    await adminPool.query(`GRANT CONNECT, CREATE ON DATABASE ${dbIdent} TO syc_migrator;`);
    await adminPool.query(`GRANT CONNECT ON DATABASE ${dbIdent} TO syc_app;`);
    // PG16+ / Neon: admin role needs membership in syc_migrator to transfer schema ownership & set default privileges
    await adminPool.query(`
      DO $$
      BEGIN
        EXECUTE format('GRANT syc_migrator TO %I', current_user);
      EXCEPTION WHEN insufficient_privilege THEN
        NULL;
      END
      $$;
    `);
    await adminPool.query(`ALTER SCHEMA public OWNER TO syc_migrator;`);
    await adminPool.query(`GRANT USAGE, CREATE ON SCHEMA public TO syc_migrator;`);
    await adminPool.query(`GRANT USAGE ON SCHEMA public TO syc_app;`);
    await adminPool.query(`
      ALTER DEFAULT PRIVILEGES FOR ROLE syc_migrator IN SCHEMA public
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO syc_app;
    `);
    await adminPool.query(`
      ALTER DEFAULT PRIVILEGES FOR ROLE syc_migrator IN SCHEMA public
        GRANT USAGE, SELECT ON SEQUENCES TO syc_app;
    `);
    await adminPool.query(`
      ALTER DEFAULT PRIVILEGES FOR ROLE syc_migrator IN SCHEMA public
        GRANT EXECUTE ON FUNCTIONS TO syc_app;
    `);

    console.log("[bootstrap-prod-db] Roles syc_migrator & syc_app provisioned.");
  } finally {
    await adminPool.end();
  }
}

async function seedProductionCatalog(appPool: Pool): Promise<void> {
  const client = await appPool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)`);
    await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [
      IDS.adminUser,
    ]);

    const tx = drizzle(client);

    await tx
      .insert(treatments)
      .values([
        {
          id: IDS.txImplants,
          slug: "dental-implants",
          category: "DENTAL",
          nameEn: "Dental implants",
          descriptionEn: "Replace missing teeth with titanium or zirconia implants",
        },
        {
          id: IDS.txVeneers,
          slug: "veneers-crowns",
          category: "DENTAL",
          nameEn: "Veneers or crowns",
          descriptionEn: "Change tooth shape or colour with porcelain veneers/crowns",
        },
        {
          id: IDS.txFullSmile,
          slug: "full-new-smile",
          category: "DENTAL",
          nameEn: "A full new smile",
          descriptionEn: "Combined restorative and aesthetic plan",
        },
      ])
      .onConflictDoNothing({ target: treatments.id });

    await tx
      .insert(b2bPlans)
      .values([
        {
          id: IDS.planVerified,
          tier: "VERIFIED",
          monthlyPriceEurCents: 29900,
          includedMonthlyCredits: 5,
          features: { badge: "Verified", priorityTieBreaker: false },
        },
        {
          id: IDS.planGrowth,
          tier: "GROWTH",
          monthlyPriceEurCents: 69900,
          includedMonthlyCredits: 15,
          features: { badge: "Verified", priorityTieBreaker: true },
        },
        {
          id: IDS.planPriority,
          tier: "PRIORITY",
          monthlyPriceEurCents: 129900,
          includedMonthlyCredits: 35,
          features: { badge: "Verified", priorityTieBreaker: true },
        },
      ])
      .onConflictDoNothing({ target: b2bPlans.id });

    for (const spec of VERIFIED_PARTNER_CLINICS) {
      await tx
        .insert(clinics)
        .values({
          id: spec.id,
          slug: spec.slug,
          name: spec.name,
          legalName: spec.legalName,
          countryCode: spec.countryCode,
          city: spec.city,
          district: spec.district,
          verificationStatus: "VERIFIED",
          languagesSpoken: spec.languagesSpoken,
          aftercarePolicy: spec.aftercarePolicy,
          logoObjectKey: spec.logoObjectKey,
          logoSurfaceTone: spec.logoSurfaceTone,
        })
        .onConflictDoUpdate({
          target: clinics.id,
          set: {
            slug: spec.slug,
            name: spec.name,
            legalName: spec.legalName,
            city: spec.city,
            district: spec.district,
            verificationStatus: "VERIFIED",
            languagesSpoken: spec.languagesSpoken,
            aftercarePolicy: spec.aftercarePolicy,
            logoObjectKey: spec.logoObjectKey,
            logoSurfaceTone: spec.logoSurfaceTone,
            updatedAt: new Date(),
          },
        });
    }

    const now = new Date();
    const nextYear = new Date(now.getTime() + 365 * 24 * 3600 * 1000);
    for (const spec of VERIFIED_PARTNER_CLINICS) {
      const existingAccr = await tx
        .select({ id: clinicAccreditations.id })
        .from(clinicAccreditations)
        .where(eq(clinicAccreditations.clinicId, spec.id))
        .limit(1);
      if (existingAccr.length === 0) {
        await tx.insert(clinicAccreditations).values({
          clinicId: spec.id,
          authority: spec.accreditation.authority,
          certificateNumber: spec.accreditation.certificateNumber,
          validFrom: now,
          validUntil: nextYear,
          verifiedByAdminId: null,
        });
      }
    }

    for (const spec of VERIFIED_PARTNER_CLINICS) {
      for (const offering of spec.treatments) {
        await tx
          .insert(clinicTreatments)
          .values({
            clinicId: spec.id,
            treatmentId: offering.treatmentId,
            priceMinEur: offering.priceMinEur,
            priceMaxEur: offering.priceMaxEur,
            stayDaysMin: offering.stayDaysMin,
            stayDaysMax: offering.stayDaysMax,
            visitsCount: offering.visitsCount,
            remoteAftercareIncluded: offering.remoteAftercareIncluded,
          })
          .onConflictDoUpdate({
            target: [clinicTreatments.clinicId, clinicTreatments.treatmentId],
            set: {
              priceMinEur: offering.priceMinEur,
              priceMaxEur: offering.priceMaxEur,
              stayDaysMin: offering.stayDaysMin,
              stayDaysMax: offering.stayDaysMax,
              visitsCount: offering.visitsCount,
              remoteAftercareIncluded: offering.remoteAftercareIncluded,
              isActive: true,
            },
          });
      }
    }

    const seedClinicIds = VERIFIED_PARTNER_CLINICS.map((c) => c.id);
    await tx
      .delete(clinicMedia)
      .where(
        and(
          inArray(clinicMedia.clinicId, seedClinicIds),
          eq(clinicMedia.mediaType, "LOGO"),
        ),
      );
    await tx.insert(clinicMedia).values(
      VERIFIED_PARTNER_CLINICS.map((spec) => ({
        clinicId: spec.id,
        bucketName: "syc-public-media",
        objectKey: spec.logoObjectKey,
        mediaType: "LOGO" as const,
        sortOrder: 0,
      })),
    );

    await tx
      .delete(clinicKnowledgeEntries)
      .where(inArray(clinicKnowledgeEntries.clinicId, seedClinicIds));
    await tx.insert(clinicKnowledgeEntries).values(
      VERIFIED_PARTNER_CLINICS.flatMap((spec) =>
        spec.knowledgeEntries.map((entry) => ({
          clinicId: spec.id,
          entryType: entry.entryType,
          title: entry.title,
          body: entry.body,
          tags: entry.tags,
          anxietyFriendly: Boolean(entry.anxietyFriendly),
          sedationAvailable: Boolean(entry.sedationAvailable),
          inHouseLab: Boolean(entry.inHouseLab),
          vipTransfer: Boolean(entry.vipTransfer),
          searchText: [
            spec.name,
            spec.district,
            spec.city,
            spec.languagesSpoken.join(" "),
            spec.aftercarePolicy,
            entry.title,
            entry.body,
            entry.tags.join(" "),
          ]
            .join(" ")
            .toLowerCase(),
        })),
      ),
    );

    // 8. Active Testing Clinic Consultant (always provisioned with strong password so live chat works)
    const pepper = process.env.SYC_BLIND_INDEX_PEPPER_HEX;
    if (pepper && /^[0-9a-fA-F]{64}$/.test(pepper)) {
      const consultantPhone =
        process.env.TEST_CONSULTANT_PHONE?.trim() || "+905061763118";
      const consultantName =
        process.env.TEST_CONSULTANT_NAME?.trim() ||
        "SelectYourClinic Dental Consultant";
      const consultantEmail = (
        process.env.CONSULTANT_BOOTSTRAP_EMAIL ??
        "consultant@selectyourclinic.com"
      )
        .trim()
        .toLowerCase();
      const consultantPassword =
        process.env.CONSULTANT_BOOTSTRAP_PASSWORD &&
        process.env.CONSULTANT_BOOTSTRAP_PASSWORD.length >= 16
          ? process.env.CONSULTANT_BOOTSTRAP_PASSWORD
          : `SYC-Guide-${randomBytes(12).toString("base64url")}!`;

      const existingConsultant = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, IDS.guideUser))
        .limit(1);

      if (existingConsultant.length === 0) {
        const guideHash = await hashPassword(consultantPassword);
        await tx.insert(users).values({
          id: IDS.guideUser,
          role: "PATIENT_GUIDE",
          emailNormalized: consultantEmail,
          emailBlindIdx: computeBlindIndex(consultantEmail, pepper),
          passwordHash: guideHash,
        });
        console.log(
          `[bootstrap-prod-db] Provisioned active consultant user (${consultantEmail}) linked to ${consultantPhone}.`,
        );
      }

      await tx
        .insert(patientGuides)
        .values({
          id: IDS.guideProfile,
          userId: IDS.guideUser,
          displayName: consultantName,
          languages: ["en", "fr", "de", "tr"],
          supportedChannels: ["IN_APP", "CALL", "WHATSAPP", "PORTAL_CHAT"],
          phoneE164: consultantPhone,
          whatsappE164: consultantPhone,
          isAvailable: true,
        })
        .onConflictDoUpdate({
          target: patientGuides.id,
          set: {
            displayName: consultantName,
            languages: ["en", "fr", "de", "tr"],
            supportedChannels: ["IN_APP", "CALL", "WHATSAPP", "PORTAL_CHAT"],
            phoneE164: consultantPhone,
            whatsappE164: consultantPhone,
            isAvailable: true,
          },
        });
    }

    if (process.env.SEED_DEMO_ACCOUNTS === "true") {
      if (!pepper || !/^[0-9a-fA-F]{64}$/.test(pepper)) {
        throw new Error(
          "SYC_BLIND_INDEX_PEPPER_HEX (64 hex chars) is required when SEED_DEMO_ACCOUNTS=true",
        );
      }

      const generatedAdminPassword =
        process.env.ADMIN_BOOTSTRAP_PASSWORD &&
        process.env.ADMIN_BOOTSTRAP_PASSWORD.length >= 16
          ? process.env.ADMIN_BOOTSTRAP_PASSWORD
          : `SYC-Admin-${randomBytes(12).toString("base64url")}!`;

      const adminEmail = (
        process.env.ADMIN_BOOTSTRAP_EMAIL ?? "admin@selectyourclinic.com"
      )
        .trim()
        .toLowerCase();

      const adminHash = await hashPassword(generatedAdminPassword);

      await tx
        .insert(users)
        .values({
          id: IDS.adminUser,
          role: "PLATFORM_ADMIN",
          emailNormalized: adminEmail,
          emailBlindIdx: computeBlindIndex(adminEmail, pepper),
          passwordHash: adminHash,
        })
        .onConflictDoNothing({ target: users.id });

      console.log(
        `[bootstrap-prod-db] Provisioned PLATFORM_ADMIN (${adminEmail}) with strong password.`,
      );
    }

    await client.query("COMMIT");
    console.log(
      `[bootstrap-prod-db] Seeded ${VERIFIED_PARTNER_CLINICS.length} verified clinics, treatments, accreditations, and knowledge entries.`,
    );
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function runBootstrapProdDb(): Promise<void> {
  const adminUrl = process.env.POSTGRES_ADMIN_URL;
  const migratorPassword = process.env.SYC_MIGRATOR_PASSWORD;
  const appPassword = process.env.SYC_APP_PASSWORD;
  const directMigratorUrl = process.env.DATABASE_MIGRATOR_URL;
  const directAppUrl = process.env.DATABASE_URL;

  let migratorUrl: string;
  let appUrl: string;

  if (!adminUrl && directMigratorUrl && directAppUrl) {
    // Managed Postgres mode when admin credentials are not provided
    console.log(
      "[bootstrap-prod-db] Using explicit DATABASE_MIGRATOR_URL and DATABASE_URL (managed Postgres mode).",
    );
    migratorUrl = directMigratorUrl;
    appUrl = directAppUrl;
  } else {
    if (!adminUrl || !migratorPassword || !appPassword) {
      throw new Error(
        "Missing required env vars: provide either (DATABASE_MIGRATOR_URL + DATABASE_URL) or (POSTGRES_ADMIN_URL + SYC_MIGRATOR_PASSWORD + SYC_APP_PASSWORD)",
      );
    }
    if (migratorPassword.length < 16 || appPassword.length < 16) {
      throw new Error(
        "SYC_MIGRATOR_PASSWORD and SYC_APP_PASSWORD must be at least 16 characters long",
      );
    }

    await bootstrapRoles(adminUrl, migratorPassword, appPassword);

    migratorUrl = withCredentials(adminUrl, "syc_migrator", migratorPassword);
    appUrl = withCredentials(adminUrl, "syc_app", appPassword);
  }

  await runMigrations(migratorUrl);

  const appPool = new Pool({ connectionString: appUrl });
  try {
    await assertUnprivilegedDbConnection(appPool);
    console.log(
      "[bootstrap-prod-db] Verified syc_app role: rolsuper=false, rolbypassrls=false (FORCE RLS enforced).",
    );

    await seedProductionCatalog(appPool);

    const check = await appPool.query<{ total: string; verified: string }>(`
      SELECT
        COUNT(*)::text AS total,
        COUNT(*) FILTER (WHERE verification_status = 'VERIFIED')::text AS verified
      FROM clinics;
    `);
    console.log(
      `[bootstrap-prod-db] Final catalog check: ${check.rows[0]?.total ?? 0} total | ${check.rows[0]?.verified ?? 0} verified.`,
    );
  } finally {
    await appPool.end();
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("bootstrap-prod-db.ts") ||
    process.argv[1].endsWith("bootstrap-prod-db.js"));

if (isDirectRun) {
  runBootstrapProdDb().catch((err) => {
    console.error("[bootstrap-prod-db] Failed:", err);
    process.exit(1);
  });
}
