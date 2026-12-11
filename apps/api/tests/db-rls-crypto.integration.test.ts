import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { getEnv } from "../src/config/env.js";
import {
  closeAppPool,
  getRawAppDb,
  withDbContext,
} from "../src/db/client.js";
import {
  auditLogs,
  b2bPlans,
  clinics,
  clinicSubscriptions,
  creditLedger,
  matches,
  medicalFiles,
  patientConsents,
  patientDataKeys,
  patientProfiles,
  qualificationSubmissions,
  users,
} from "../src/db/schema.js";
import { runSeed } from "../src/db/seed.js";
import {
  appendCreditLedgerEntry,
  InsufficientCreditsError,
} from "../src/billing/credit-ledger.js";
import {
  computeBlindIndex,
  LocalMasterKeyProvider,
  PatientDataShreddedError,
  PatientEnvelopeCrypto,
} from "../src/security/crypto/index.js";
import { LocalSafeScanner } from "../src/security/scanner/malware-scanner.js";
import { S3CompatibleStorageProvider } from "../src/storage/storage-provider.js";
import { cleanupSyntheticTestFixtures } from "./helpers/test-cleanup.js";

const IDS = {
  adminUser: "10000000-0000-4000-8000-000000000001",
  alderAdminUser: "10000000-0000-4000-8000-000000000011",
  birchAdminUser: "10000000-0000-4000-8000-000000000012",
  patient1User: "10000000-0000-4000-8000-000000000021",
  patient1Profile: "30000000-0000-4000-8000-000000000001",
  clinicAlder: "40000000-0000-4000-8000-000000000001",
  clinicBirch: "40000000-0000-4000-8000-000000000002",
  clinicCedar: "40000000-0000-4000-8000-000000000003",
  planVerified: "60000000-0000-4000-8000-000000000001",
  qual1: "70000000-0000-4000-8000-000000000001",
  matchAlder: "80000000-0000-4000-8000-000000000001",
  matchBirch: "80000000-0000-4000-8000-000000000002",
  matchCedar: "80000000-0000-4000-8000-000000000003",
};

describe("Phase 2 — PostgreSQL 16 RLS, Ledger Immutability, Envelope Crypto & 0 EUR Infra", () => {
  const env = getEnv();
  const keyProvider = new LocalMasterKeyProvider(
    env.SYC_MASTER_KEY_HEX,
    env.SYC_MASTER_KEY_VERSION,
  );
  const envelopeCrypto = new PatientEnvelopeCrypto(keyProvider);

  beforeAll(async () => {
    await runSeed();
  });

  afterAll(async () => {
    await cleanupSyntheticTestFixtures();
    await runSeed();
    await closeAppPool();
  });

  it("0. Confirms application connection runs as unprivileged syc_app (no SUPERUSER, no BYPASSRLS)", async () => {
    const rawDb = getRawAppDb();
    const res = await rawDb.execute(sql`
      SELECT rolname, rolsuper, rolbypassrls
      FROM pg_roles
      WHERE rolname = current_user
    `);
    const row = res.rows[0] as {
      rolname: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
    };
    expect(row.rolname).toBe("syc_app");
    expect(row.rolsuper).toBe(false);
    expect(row.rolbypassrls).toBe(false);
  });

  it("1. Fail-Closed RLS: direct queries without withDbContext return 0 rows on sensitive tables", async () => {
    const rawDb = getRawAppDb();

    const [matchRows, profileRows, ledgerRows, fileRows, subRows] =
      await Promise.all([
        rawDb.select().from(matches),
        rawDb.select().from(patientProfiles),
        rawDb.select().from(creditLedger),
        rawDb.select().from(medicalFiles),
        rawDb.select().from(clinicSubscriptions),
      ]);

    expect(matchRows).toHaveLength(0);
    expect(profileRows).toHaveLength(0);
    expect(ledgerRows).toHaveLength(0);
    expect(fileRows).toHaveLength(0);
    expect(subRows).toHaveLength(0);
  });

  it("2. Anti-IDOR Multi-Tenant: Clinic A cannot read, update, or insert into Clinic B resources", async () => {
    await withDbContext(
      {
        userId: IDS.alderAdminUser,
        role: "CLINIC_ADMIN",
        clinicId: IDS.clinicAlder,
      },
      async (tx) => {
        // Can see own matched lead (Alder)
        const ownMatches = await tx.select().from(matches);
        expect(ownMatches.every((m) => m.clinicId === IDS.clinicAlder)).toBe(true);
        expect(ownMatches.some((m) => m.id === IDS.matchAlder)).toBe(true);

        // Cannot read Clinic B (Birch) or Clinic C (Cedar) matches
        const crossMatch = await tx
          .select()
          .from(matches)
          .where(eq(matches.clinicId, IDS.clinicBirch));
        expect(crossMatch).toHaveLength(0);

        // Cannot update Clinic B match (0 rows affected)
        const updatedCross = await tx
          .update(matches)
          .set({ state: "OFFER_SENT" })
          .where(eq(matches.id, IDS.matchBirch))
          .returning();
        expect(updatedCross).toHaveLength(0);

        // Cannot read Clinic B subscriptions or credit_ledger
        const crossSubs = await tx
          .select()
          .from(clinicSubscriptions)
          .where(eq(clinicSubscriptions.clinicId, IDS.clinicBirch));
        expect(crossSubs).toHaveLength(0);

        const crossLedger = await tx
          .select()
          .from(creditLedger)
          .where(eq(creditLedger.clinicId, IDS.clinicBirch));
        expect(crossLedger).toHaveLength(0);

        // Cannot insert a ledger entry for Clinic B (RLS WITH CHECK violation)
        let rlsError: unknown = null;
        try {
          await tx.insert(creditLedger).values({
            clinicId: IDS.clinicBirch,
            delta: 100,
            balanceAfter: 110,
            reason: "ADMIN_ADJUSTMENT",
            idempotencyKey: `idor-attempt-${randomUUID()}`,
          });
        } catch (err) {
          rlsError = err;
        }
        expect(rlsError).toBeInstanceOf(Error);
        const rlsText = [
          (rlsError as Error)?.message,
          (rlsError as { cause?: { message?: string } })?.cause?.message,
        ]
          .filter(Boolean)
          .join(" ");
        expect(rlsText).toMatch(/row-level security/i);
      },
    );
  });

  it("3. Medical Consent Guard: Clinic A loses access to medical_files immediately when patient revokes consent", async () => {
    const tempPatientUserId = randomUUID();
    const tempPatientProfileId = randomUUID();
    const tempFileId = randomUUID();
    const consentId = randomUUID();

    // Provision isolated patient + file + consent under PLATFORM_ADMIN, then grant/revoke as PATIENT
    await withDbContext(
      { userId: IDS.adminUser, role: "PLATFORM_ADMIN" },
      async (tx) => {
        await tx.insert(users).values({
          id: tempPatientUserId,
          role: "PATIENT",
          emailNormalized: `consent-test-${tempPatientUserId}@patient.local`,
          emailBlindIdx: computeBlindIndex(
            `consent-test-${tempPatientUserId}@patient.local`,
            env.SYC_BLIND_INDEX_PEPPER_HEX,
          ),
          passwordHash: "scrypt:test:test",
        });

        const { plaintextKey, wrapped } =
          await envelopeCrypto.generateWrappedForPatient(tempPatientProfileId);
        const enc = envelopeCrypto.encryptPhiWithDek(
          tempPatientProfileId,
          plaintextKey,
          { firstName: "Erika", lastName: "Mustermann" },
        );
        plaintextKey.fill(0);

        await tx.insert(patientProfiles).values({
          id: tempPatientProfileId,
          userId: tempPatientUserId,
          ...enc,
          preferredLocale: "de",
          countryCode: "DE",
        });
        await envelopeCrypto.saveWrappedPatientKey(
          tx,
          tempPatientProfileId,
          wrapped,
        );

        await tx.insert(medicalFiles).values({
          id: tempFileId,
          patientId: tempPatientProfileId,
          bucketName: "syc-medical-vault",
          objectKey: `patients/${tempPatientProfileId}/opg-xray.jpg`,
          sha256: "b".repeat(64),
          mimeType: "image/jpeg",
          sizeBytes: 120000,
          scanStatus: "CLEAN",
        });
      },
    );

    // Patient grants consent to Clinic Alder
    await withDbContext(
      { userId: tempPatientUserId, role: "PATIENT" },
      async (tx) => {
        await tx.insert(patientConsents).values({
          id: consentId,
          patientId: tempPatientProfileId,
          clinicId: IDS.clinicAlder,
          purpose: "MEDICAL_FILE_ACCESS",
          ipHash: "h1",
          userAgentHash: "ua1",
        });
      },
    );

    // Clinic Alder CAN see the medical file metadata while consent is active
    const visibleWithConsent = await withDbContext(
      {
        userId: IDS.alderAdminUser,
        role: "CLINIC_ADMIN",
        clinicId: IDS.clinicAlder,
      },
      async (tx) =>
        tx
          .select()
          .from(medicalFiles)
          .where(eq(medicalFiles.id, tempFileId)),
    );
    expect(visibleWithConsent).toHaveLength(1);

    // Clinic Birch STILL cannot see it (never had consent)
    const visibleToBirch = await withDbContext(
      {
        userId: IDS.birchAdminUser,
        role: "CLINIC_ADMIN",
        clinicId: IDS.clinicBirch,
      },
      async (tx) =>
        tx
          .select()
          .from(medicalFiles)
          .where(eq(medicalFiles.id, tempFileId)),
    );
    expect(visibleToBirch).toHaveLength(0);

    // Patient revokes consent
    await withDbContext(
      { userId: tempPatientUserId, role: "PATIENT" },
      async (tx) => {
        await tx
          .update(patientConsents)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(patientConsents.id, consentId),
              isNull(patientConsents.revokedAt),
            ),
          );
      },
    );

    // Clinic Alder immediately gets 0 rows
    const visibleAfterRevoke = await withDbContext(
      {
        userId: IDS.alderAdminUser,
        role: "CLINIC_ADMIN",
        clinicId: IDS.clinicAlder,
      },
      async (tx) =>
        tx
          .select()
          .from(medicalFiles)
          .where(eq(medicalFiles.id, tempFileId)),
    );
    expect(visibleAfterRevoke).toHaveLength(0);
  });

  it("4a. Append-Only Immutability: UPDATE and DELETE fail on credit_ledger and audit_logs", async () => {
    await withDbContext(
      { userId: IDS.adminUser, role: "PLATFORM_ADMIN" },
      async (tx) => {
        await expect(
          tx
            .update(creditLedger)
            .set({ delta: 9999 })
            .where(eq(creditLedger.clinicId, IDS.clinicAlder)),
        ).rejects.toThrow();

        await expect(
          tx
            .delete(creditLedger)
            .where(eq(creditLedger.clinicId, IDS.clinicAlder)),
        ).rejects.toThrow();

        await expect(
          tx
            .update(auditLogs)
            .set({ action: "TAMPERED" })
            .where(eq(auditLogs.action, "DB_SEED_COMPLETED")),
        ).rejects.toThrow();

        await expect(
          tx
            .delete(auditLogs)
            .where(eq(auditLogs.action, "DB_SEED_COMPLETED")),
        ).rejects.toThrow();
      },
    );
  });

  it("4b. Credit Ledger Concurrency: 2 simultaneous debits on balance=1 yield 1 success, 1 failure, balance>=0", async () => {
    const testClinicId = randomUUID();

    // Create an isolated clinic with balance = 1 credit
    await withDbContext(
      { userId: IDS.adminUser, role: "PLATFORM_ADMIN" },
      async (tx) => {
        await tx.insert(clinics).values({
          id: testClinicId,
          slug: `concurrency-clinic-${testClinicId.slice(0, 8)}`,
          name: "Concurrency Test Clinic",
          legalName: "Concurrency Test A.Ş.",
          countryCode: "TR",
          city: "Istanbul",
          district: "Levent",
          verificationStatus: "VERIFIED",
          languagesSpoken: ["en"],
          aftercarePolicy: "Remote video follow-up",
        });

        await appendCreditLedgerEntry(tx, {
          clinicId: testClinicId,
          delta: 1,
          reason: "PACK_PURCHASE",
          idempotencyKey: `grant:${testClinicId}`,
        });
      },
    );

    // Fire 2 concurrent debits of -1 each under PLATFORM_ADMIN / CLINIC_ADMIN
    const results = await Promise.allSettled([
      withDbContext(
        {
          userId: IDS.adminUser,
          role: "PLATFORM_ADMIN",
        },
        async (tx) =>
          appendCreditLedgerEntry(tx, {
            clinicId: testClinicId,
            delta: -1,
            reason: "LEAD_UNLOCK",
            idempotencyKey: `debit-1:${testClinicId}`,
          }),
      ),
      withDbContext(
        {
          userId: IDS.adminUser,
          role: "PLATFORM_ADMIN",
        },
        async (tx) =>
          appendCreditLedgerEntry(tx, {
            clinicId: testClinicId,
            delta: -1,
            reason: "LEAD_UNLOCK",
            idempotencyKey: `debit-2:${testClinicId}`,
          }),
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      InsufficientCreditsError,
    );

    // Verify final balance in DB is 0 (>= 0)
    const latestBalance = await withDbContext(
      { userId: IDS.adminUser, role: "PLATFORM_ADMIN" },
      async (tx) => {
        const rows = await tx
          .select({ balanceAfter: creditLedger.balanceAfter })
          .from(creditLedger)
          .where(eq(creditLedger.clinicId, testClinicId))
          .orderBy(desc(creditLedger.createdAt), desc(creditLedger.id))
          .limit(1);
        return rows[0]?.balanceAfter;
      },
    );
    expect(latestBalance).toBe(0);
  });

  it("5. Envelope Encryption & Crypto-Shredding: PHI is never plaintext in DB and becomes undecryptable after shred", async () => {
    const tempUserId = randomUUID();
    const tempPatientId = randomUUID();
    const secretMedicalNote = "Severe bone resorption at #36, sinus lift required";

    let savedCipherRow: {
      firstNameEnc: string;
      lastNameEnc: string;
      phoneEnc: string | null;
      medicalNotesEnc: string | null;
      dentalHistoryEnc: string | null;
      allergiesEnc: string | null;
    } | null = null;

    // Provision patient with encrypted PHI
    await withDbContext(
      { userId: IDS.adminUser, role: "PLATFORM_ADMIN" },
      async (tx) => {
        await tx.insert(users).values({
          id: tempUserId,
          role: "PATIENT",
          emailNormalized: `shred-test-${tempUserId}@patient.local`,
          emailBlindIdx: computeBlindIndex(
            `shred-test-${tempUserId}@patient.local`,
            env.SYC_BLIND_INDEX_PEPPER_HEX,
          ),
          passwordHash: "scrypt:test:test",
        });

        const { plaintextKey, wrapped } =
          await envelopeCrypto.generateWrappedForPatient(tempPatientId);
        const enc = envelopeCrypto.encryptPhiWithDek(tempPatientId, plaintextKey, {
          firstName: "Marc",
          lastName: "Dupont",
          phone: "+33699887766",
          medicalNotes: secretMedicalNote,
          dentalHistory: "Wisdom teeth extracted 2018",
          allergies: "Latex",
        });
        plaintextKey.fill(0);

        const [inserted] = await tx
          .insert(patientProfiles)
          .values({
            id: tempPatientId,
            userId: tempUserId,
            ...enc,
            phoneBlindIdx: computeBlindIndex(
              "+33699887766",
              env.SYC_BLIND_INDEX_PEPPER_HEX,
            ),
            preferredLocale: "fr",
            countryCode: "FR",
          })
          .returning();

        await envelopeCrypto.saveWrappedPatientKey(tx, tempPatientId, wrapped);
        savedCipherRow = inserted ?? null;
      },
    );

    expect(savedCipherRow).not.toBeNull();
    // Plaintext MUST NOT exist in DB ciphertext columns
    expect(savedCipherRow!.firstNameEnc).toMatch(/^v1:/);
    expect(savedCipherRow!.firstNameEnc).not.toContain("Marc");
    expect(savedCipherRow!.medicalNotesEnc).not.toContain(secretMedicalNote);

    // Patient CAN decrypt before shredding
    const decryptedBefore = await withDbContext(
      { userId: tempUserId, role: "PATIENT" },
      async (tx) =>
        envelopeCrypto.decryptPhi(tx, tempPatientId, savedCipherRow!),
    );
    expect(decryptedBefore.firstName).toBe("Marc");
    expect(decryptedBefore.medicalNotes).toBe(secretMedicalNote);
    expect(decryptedBefore.allergies).toBe("Latex");

    // Crypto-shred the patient's DEK
    await withDbContext(
      { userId: tempUserId, role: "PATIENT" },
      async (tx) => {
        await envelopeCrypto.cryptoShredPatient(tx, tempPatientId);
      },
    );

    // Verify DEK row is nulled and shreddedAt is recorded
    const dekRow = await withDbContext(
      { userId: tempUserId, role: "PATIENT" },
      async (tx) => {
        const rows = await tx
          .select()
          .from(patientDataKeys)
          .where(eq(patientDataKeys.patientId, tempPatientId));
        return rows[0];
      },
    );
    expect(dekRow?.wrappedDekCiphertext).toBeNull();
    expect(dekRow?.shreddedAt).toBeInstanceOf(Date);

    // Even with a saved backup copy of the ciphertext, decryption now permanently fails
    await expect(
      withDbContext({ userId: tempUserId, role: "PATIENT" }, async (tx) =>
        envelopeCrypto.decryptPhi(tx, tempPatientId, savedCipherRow!),
      ),
    ).rejects.toThrow(PatientDataShreddedError);
  });

  it("6. Local 0 EUR StorageProvider (MinIO) & LocalSafeScanner work end-to-end", async () => {
    const scanner = new LocalSafeScanner();
    const fakeSvgPayload = Buffer.from("<svg onload='alert(1)'></svg>", "utf8");
    const svgCheck = await scanner.scanBuffer(fakeSvgPayload, "image/jpeg");
    expect(svgCheck.clean).toBe(false);

    const validJpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const jpgCheck = await scanner.scanBuffer(validJpegHeader, "image/jpeg");
    expect(jpgCheck.clean).toBe(true);
    expect(jpgCheck.detectedMime).toBe("image/jpeg");

    const storage = new S3CompatibleStorageProvider(env);
    const key = `test-probe/${randomUUID()}.jpg`;
    await storage.putObject({
      bucketKind: "medical",
      objectKey: key,
      body: validJpegHeader,
      contentType: "image/jpeg",
    });

    const signedGet = await storage.createPresignedDownloadUrl({
      bucketKind: "medical",
      objectKey: key,
      expiresInSeconds: 60,
    });
    const res = await fetch(signedGet);
    expect(res.status).toBe(200);
    const downloaded = Buffer.from(await res.arrayBuffer());
    expect(downloaded.equals(validJpegHeader)).toBe(true);

    // Without presigned URL, private medical bucket denies anonymous access
    const anonRes = await fetch(
      `${env.S3_ENDPOINT}/${env.S3_MEDICAL_BUCKET}/${key}`,
    );
    expect(anonRes.status).toBe(403);

    await storage.deleteObject({ bucketKind: "medical", objectKey: key });
  });
});
