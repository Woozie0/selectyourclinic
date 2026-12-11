# Security Incident Response & Cryptographic Key Rotation

## 1. Zero-Downtime EdDSA (Ed25519) JWT Key Rotation
Access tokens carry an explicit `kid` header (`JWT_KID`, max TTL `10m`) and `EdDsaJwtService` supports dual-key verification (`JWT_ED25519_PUBLIC_KEY_B64` + `JWT_ED25519_PREVIOUS_PUBLIC_KEY_B64`).

1. Generate a new Ed25519 keypair and assign a new `JWT_KID` (e.g. `syc-ed25519-2026-07`).
2. Keep the outgoing public key in `JWT_PREVIOUS_KID` and `JWT_ED25519_PREVIOUS_PUBLIC_KEY_B64`.
3. Set the new keypair in `JWT_ED25519_PRIVATE_KEY_B64` / `JWT_ED25519_PUBLIC_KEY_B64` and roll API containers.
4. Existing `10m` access tokens remain valid via `JWT_PREVIOUS_KID` during rollout; new tokens and `/auth/refresh` rotations issue tokens under the new key.
5. After `> 15 minutes`, remove `JWT_PREVIOUS_KID` / `JWT_ED25519_PREVIOUS_PUBLIC_KEY_B64` and redeploy.

**Emergency Compromise Procedure:** Immediately remove `JWT_ED25519_PREVIOUS_PUBLIC_KEY_B64`, rotate the active Ed25519 keypair, and revoke active refresh sessions in `user_sessions` (`UPDATE user_sessions SET revoked_at = NOW() WHERE revoked_at IS NULL`) to force re-authentication + MFA challenge across all privileged accounts.

---

## 2. Envelope Encryption Master Key Rotation (`SYC_MASTER_KEY_HEX`)
Patient PHI columns (`patient_profiles`), encrypted match messages (`messages`), and concierge conversation turns (`concierge_turns`) are encrypted using per-patient 256-bit DEKs stored wrapped in `patient_data_keys` (`key_version`).

1. Provision a new KEK / KMS key version (`SYC_MASTER_KEY_VERSION=2`) in `KeyProvider`.
2. Run a controlled re-wrapping maintenance job under `syc_app` (`PLATFORM_ADMIN` transaction): unwrap each non-shredded `patient_data_keys` DEK (`shredded_at IS NULL`) under version `1` and re-wrap it under version `2` without ever decrypting or writing plaintext PHI.
3. Update `SYC_MASTER_KEY_VERSION=2` and retire key version `1`.

---

## 3. GDPR / KVKK Security Incident Protocol (72-Hour SLA)
1. **Contain & Preserve Forensics:**
   - Capture live container logs (JSON Pino logs containing `X-Request-Id` correlation IDs and zero PHI) and snapshot `audit_logs` (immutable append-only table).
   - Rotate affected credentials (`STRIPE_WEBHOOK_SECRET`, `JWT_ED25519_*`, `SYC_APP_PASSWORD`, `VALKEY_PASSWORD`).
2. **Assess Scope Without Reading Raw PHI:**
   - Query `audit_logs` filtering on `MEDICAL_FILE_ACCESSED`, `AUTH_TOKEN_REUSE_DETECTED`, `AUTH_MFA_CHALLENGE_FAILED`, and `CONSENT_REVOKED` timestamps (`GET /api/v1/admin/audit-logs`).
3. **Notification (< 72 Hours):**
   - Under EU GDPR Article 33 and Turkish KVKK breach rules, prepare supervisory authority & affected data-subject notice detailing affected categories, containment time, and mitigating technical controls (DEK encryption + RLS isolation).
4. **Backup Verification Drill (Monthly):**
   - Run `infra/scripts/backup-db.sh` and restore into an isolated temporary DB with `infra/scripts/restore-db.sh` to verify `.sha256` checksum, decryption key, RLS triggers, and record counts.
