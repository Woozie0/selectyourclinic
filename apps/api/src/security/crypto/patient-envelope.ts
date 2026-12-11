import { eq } from "drizzle-orm";
import type { AppDatabase } from "../../db/client.js";
import { patientDataKeys } from "../../db/schema.js";
import {
  decryptWithDek,
  encryptWithDek,
  type KeyProvider,
} from "./key-provider.js";

export class PatientDataShreddedError extends Error {
  constructor(patientId: string) {
    super(
      `Patient DEK for ${patientId} has been crypto-shredded; PHI is permanently undecryptable`,
    );
    this.name = "PatientDataShreddedError";
  }
}

export interface PatientPhiInput {
  firstName: string;
  lastName: string;
  phone?: string | null;
  medicalNotes?: string | null;
  dentalHistory?: string | null;
  allergies?: string | null;
}

export interface EncryptedPatientPhi {
  firstNameEnc: string;
  lastNameEnc: string;
  phoneEnc: string | null;
  medicalNotesEnc: string | null;
  dentalHistoryEnc: string | null;
  allergiesEnc: string | null;
  keyVersion: number;
}

export interface DecryptedPatientPhi {
  firstName: string;
  lastName: string;
  phone: string | null;
  medicalNotes: string | null;
  dentalHistory: string | null;
  allergies: string | null;
}

function dekWrapAad(patientId: string): string {
  return `syc:patient-dek:${patientId}`;
}

function fieldAad(patientId: string, fieldName: string): string {
  return `syc:phi:${patientId}:${fieldName}`;
}

export class PatientEnvelopeCrypto {
  constructor(private readonly keyProvider: KeyProvider) {}

  async provisionPatientKey(db: AppDatabase, patientId: string): Promise<Buffer> {
    const { plaintextKey, wrapped } = await this.generateWrappedForPatient(
      patientId,
    );

    await this.saveWrappedPatientKey(db, patientId, wrapped);

    return plaintextKey;
  }

  async saveWrappedPatientKey(
    db: AppDatabase,
    patientId: string,
    wrapped: {
      ciphertextB64: string;
      ivB64: string;
      authTagB64: string;
      keyVersion: number;
    },
  ): Promise<void> {
    await db.insert(patientDataKeys).values({
      patientId,
      wrappedDekCiphertext: wrapped.ciphertextB64,
      wrappedDekIv: wrapped.ivB64,
      wrappedDekAuthTag: wrapped.authTagB64,
      masterKeyVersion: wrapped.keyVersion,
      shreddedAt: null,
    });
  }

  async generateWrappedForPatient(patientId: string) {
    const { plaintextKey } = await this.keyProvider.generateDataKey();
    const wrapped = await this.wrapForPatient(patientId, plaintextKey);
    return { plaintextKey, wrapped };
  }

  private async wrapForPatient(patientId: string, plaintextKey: Buffer) {
    return this.keyProvider.wrapDataKey(plaintextKey, dekWrapAad(patientId));
  }

  async loadPatientDek(db: AppDatabase, patientId: string): Promise<Buffer> {
    const rows = await db
      .select()
      .from(patientDataKeys)
      .where(eq(patientDataKeys.patientId, patientId))
      .limit(1);

    const row = rows[0];
    if (
      !row ||
      row.shreddedAt !== null ||
      !row.wrappedDekCiphertext ||
      !row.wrappedDekIv ||
      !row.wrappedDekAuthTag
    ) {
      throw new PatientDataShreddedError(patientId);
    }

    return this.keyProvider.unwrapDataKey(
      {
        ciphertextB64: row.wrappedDekCiphertext,
        ivB64: row.wrappedDekIv,
        authTagB64: row.wrappedDekAuthTag,
        keyVersion: row.masterKeyVersion,
      },
      dekWrapAad(patientId),
    );
  }

  encryptPhiWithDek(
    patientId: string,
    dek: Buffer,
    input: PatientPhiInput,
  ): EncryptedPatientPhi {
    return {
      firstNameEnc: encryptWithDek(
        dek,
        input.firstName,
        fieldAad(patientId, "first_name"),
      ),
      lastNameEnc: encryptWithDek(
        dek,
        input.lastName,
        fieldAad(patientId, "last_name"),
      ),
      phoneEnc: input.phone
        ? encryptWithDek(dek, input.phone, fieldAad(patientId, "phone"))
        : null,
      medicalNotesEnc: input.medicalNotes
        ? encryptWithDek(
            dek,
            input.medicalNotes,
            fieldAad(patientId, "medical_notes"),
          )
        : null,
      dentalHistoryEnc: input.dentalHistory
        ? encryptWithDek(
            dek,
            input.dentalHistory,
            fieldAad(patientId, "dental_history"),
          )
        : null,
      allergiesEnc: input.allergies
        ? encryptWithDek(dek, input.allergies, fieldAad(patientId, "allergies"))
        : null,
      keyVersion: this.keyProvider.currentKeyVersion,
    };
  }

  async decryptPhi(
    db: AppDatabase,
    patientId: string,
    encrypted: {
      firstNameEnc: string;
      lastNameEnc: string;
      phoneEnc: string | null;
      medicalNotesEnc: string | null;
      dentalHistoryEnc: string | null;
      allergiesEnc: string | null;
    },
  ): Promise<DecryptedPatientPhi> {
    const dek = await this.loadPatientDek(db, patientId);
    try {
      return {
        firstName: decryptWithDek(
          dek,
          encrypted.firstNameEnc,
          fieldAad(patientId, "first_name"),
        ),
        lastName: decryptWithDek(
          dek,
          encrypted.lastNameEnc,
          fieldAad(patientId, "last_name"),
        ),
        phone: encrypted.phoneEnc
          ? decryptWithDek(
              dek,
              encrypted.phoneEnc,
              fieldAad(patientId, "phone"),
            )
          : null,
        medicalNotes: encrypted.medicalNotesEnc
          ? decryptWithDek(
              dek,
              encrypted.medicalNotesEnc,
              fieldAad(patientId, "medical_notes"),
            )
          : null,
        dentalHistory: encrypted.dentalHistoryEnc
          ? decryptWithDek(
              dek,
              encrypted.dentalHistoryEnc,
              fieldAad(patientId, "dental_history"),
            )
          : null,
        allergies: encrypted.allergiesEnc
          ? decryptWithDek(
              dek,
              encrypted.allergiesEnc,
              fieldAad(patientId, "allergies"),
            )
          : null,
      };
    } finally {
      dek.fill(0);
    }
  }

  private async encryptScopedEnvelope(
    db: AppDatabase,
    patientId: string,
    aad: string,
    plaintext: string,
  ): Promise<{
    ciphertext: string;
    iv: string;
    authTag: string;
    keyVersion: number;
  }> {
    const dek = await this.loadPatientDek(db, patientId);
    try {
      const packed = encryptWithDek(dek, plaintext, aad);
      const [, iv, authTag, ciphertext] = packed.split(":") as [
        string,
        string,
        string,
        string,
      ];
      return {
        ciphertext,
        iv,
        authTag,
        keyVersion: this.keyProvider.currentKeyVersion,
      };
    } finally {
      dek.fill(0);
    }
  }

  private async decryptScopedEnvelope(
    db: AppDatabase,
    patientId: string,
    aad: string,
    payload: { ciphertext: string; iv: string; authTag: string },
  ): Promise<string> {
    const dek = await this.loadPatientDek(db, patientId);
    try {
      const packed = `v1:${payload.iv}:${payload.authTag}:${payload.ciphertext}`;
      return decryptWithDek(dek, packed, aad);
    } finally {
      dek.fill(0);
    }
  }

  /**
   * Encrypts an arbitrary patient-scoped message string using the patient's DEK
   * and returns discrete envelope parts for storage in `messages`.
   */
  async encryptPatientMessage(
    db: AppDatabase,
    patientId: string,
    matchId: string,
    plaintext: string,
  ) {
    return this.encryptScopedEnvelope(
      db,
      patientId,
      `syc:msg:${patientId}:${matchId}`,
      plaintext,
    );
  }

  async decryptPatientMessage(
    db: AppDatabase,
    patientId: string,
    matchId: string,
    payload: { ciphertext: string; iv: string; authTag: string },
  ): Promise<string> {
    return this.decryptScopedEnvelope(
      db,
      patientId,
      `syc:msg:${patientId}:${matchId}`,
      payload,
    );
  }

  /**
   * Encrypts a concierge turn using the patient's DEK so GDPR crypto-shredding
   * renders the full concierge history permanently undecryptable.
   */
  async encryptConciergeTurn(
    db: AppDatabase,
    patientId: string,
    threadId: string,
    plaintext: string,
  ) {
    return this.encryptScopedEnvelope(
      db,
      patientId,
      `syc:concierge:${patientId}:${threadId}`,
      plaintext,
    );
  }

  async decryptConciergeTurn(
    db: AppDatabase,
    patientId: string,
    threadId: string,
    payload: { ciphertext: string; iv: string; authTag: string },
  ): Promise<string> {
    return this.decryptScopedEnvelope(
      db,
      patientId,
      `syc:concierge:${patientId}:${threadId}`,
      payload,
    );
  }

  /**
   * GDPR Art. 17 Crypto-Shredding:
   * Permanently destroys the patient's wrapped DEK so any encrypted PHI (including backups)
   * becomes mathematically undecryptable forever.
   */
  async cryptoShredPatient(db: AppDatabase, patientId: string): Promise<void> {
    await db
      .update(patientDataKeys)
      .set({
        wrappedDekCiphertext: null,
        wrappedDekIv: null,
        wrappedDekAuthTag: null,
        shreddedAt: new Date(),
      })
      .where(eq(patientDataKeys.patientId, patientId));
  }
}
