# SelectYourClinic — Complete Security Architecture

> **Domain:** `https://selectyourclinic.com`  
> **Data Classification:** Special Category Personal Health Data (**GDPR Art. 9** + **KVKK** cross-border medical transfers) & Multi-Tenant B2B Commercial Data  
> **Security Model:** Zero-Trust Defense-in-Depth — every layer enforces its own boundary independently (Edge → Browser/CSP → API/Zod → Auth/MFA → Envelope Crypto → PostgreSQL `FORCE ROW LEVEL SECURITY`).

---

## 1. Defense-in-Depth Security Layers

```mermaid
flowchart TD
    L1["Layer 1 — Network & Edge\nCloudflare / Render TLS 1.3 · HSTS Preload (2 yrs)\n308 www -> apex Canonical Redirect · Fail-Fast Boot Checks"]
    L2["Layer 2 — Browser & HTTP Hardening\nPer-Request Cryptographic CSP Nonces (strict-dynamic)\nCOOP · CORP · X-Frame-Options: DENY · nosniff\nPermissions-Policy: camera=(self) · Zero-PHI PWA Service Worker"]
    L3["Layer 3 — API Perimeter & Abuse Defense\nFastify v5 + Strict Zod Input & Output Serialization\n64 KiB JSON Body Limit · Upstash Redis Distributed Rate Limits\nProgressive Account Lockout · RFC 7807 Errors (Zero Stack/SQL Leaks)"]
    L4["Layer 4 — Identity, Auth & RBAC\nArgon2id (64 MiB) + Timing-Safe Anti-Enumeration\nEdDSA (Ed25519) 10m In-Memory JWT · Rotating __Host- HttpOnly Cookie\nGoogle OAuth 2.0 + PKCE (S256) + OIDC JWKS\nMandatory RFC 6238 2FA TOTP (Clinics, Guides, Admins)"]
    L5["Layer 5 — Application Cryptography & Vault\nPer-Patient AES-256-GCM Envelope Encryption (DEK + Master Key)\nHMAC-SHA256 Blind Indexes · 1-Click Crypto-Shredding\nsharp Full Pixel Re-Encoding (100% EXIF/GPS Strip) · Malicious PDF Block\n60-Second Presigned Vault URLs · Per-Clinic Revocable Consents"]
    L6["Layer 6 — Database Engine Isolation\nNeon PostgreSQL 16 under unprivileged syc_app\nNOSUPERUSER · NOBYPASSRLS · FORCE ROW LEVEL SECURITY\nImmutable credit_ledger & audit_logs · Pino Zero-PHI Log Redaction"]

    L1 --> L2 --> L3 --> L4 --> L5 --> L6
```

---

## 2. Authentication, Session & Token-Theft Protection

```mermaid
sequenceDiagram
    participant Client as Browser (React Memory)
    participant API as Fastify Auth Module
    participant Redis as Upstash Redis (TLS)
    participant DB as Neon Postgres (RLS)

    Note over Client,DB: Login (Phone/Email + Argon2id OR Google OAuth 2.0 + PKCE + JWKS)
    Client->>API: POST /api/v1/auth/login (or /auth/google/callback)
    API->>Redis: Check IP rate limit & progressive lockout on blind index
    API->>DB: Lookup user via HMAC-SHA256 blind index
    Note right of API: Unknown user -> verifyDummyPassword() to prevent timing enumeration
    API->>DB: Insert user_sessions (SHA-256 refresh hash, family_id, expires_at)
    API-->>Client: __Host-syc_refresh (HttpOnly; Secure; SameSite=Strict) + 10m EdDSA JWT (memory only)

    Note over Client,DB: Silent Refresh + Theft Detection
    Client->>API: POST /api/v1/auth/refresh + Header X-SYC-CSRF: 1 + Origin check
    API->>DB: Lookup SHA-256(cookie)
    alt Token already revoked (REPLAY / THEFT!)
        API->>DB: Revoke ENTIRE family_id immediately
        API->>DB: Write AUTH_TOKEN_REUSE_DETECTED to audit_logs
        API-->>Client: 401 Unauthorized + Clear cookie
    else Valid active token
        API->>DB: Mark old session revoked + link replaced_by_session_id
        API-->>Client: New rotated __Host-syc_refresh + fresh 10m EdDSA JWT
    end
```

### Key Auth & RBAC Controls
- **Password Hashing (`node:crypto` native):** Argon2id (64 MiB memory, 3 iterations, parallelism 1) with constant-time comparison (`timingSafeEqual`) and dummy hash execution on unknown identifiers to eliminate account-enumeration timing channels.
- **Zero `localStorage` / `sessionStorage` Secrets:** The 10-minute EdDSA (`Ed25519`, with `kid` key-rotation support) Access JWT is stored **strictly in React memory** and sent only via `Authorization: Bearer <token>` (never in URL query strings).
- **CSRF Double-Check on Cookie Endpoints:** `/api/v1/auth/refresh` and `/logout` require `SameSite=Strict`, strict `Origin`/`Referer` allowlist matching, and custom header `X-SYC-CSRF: 1`.
- **Google OAuth 2.0 + OIDC Hardening:** Uses PKCE (`S256`), single-use cryptographic `state` + `nonce` stored in Redis (10-min TTL, deleted immediately on callback), strict origin allowlist validation (`CORS_ALLOWED_ORIGINS`), and cryptographic `id_token` verification against Google's official JWKS (`https://www.googleapis.com/oauth2/v3/certs`), requiring `email_verified === true`.
- **Mandatory 2FA TOTP (RFC 6238):** Enforced via middleware (`requireMfaForPrivilegedRoles`) on `CLINIC_ADMIN`, `CLINIC_STAFF`, `PATIENT_GUIDE`, and `PLATFORM_ADMIN`. Any session with `mfa: false` receives **`403 MFA_REQUIRED`** on all business routes. TOTP secrets are stored encrypted at rest, QR codes are generated 100% offline as pure SVG, 8 single-use backup codes are blind-indexed, and used 6-digit codes are replay-blocked in Redis for 90 seconds.
- **SSE Real-Time Auth Without JWT in URLs:** Clients request a single-use 30-second ephemeral ticket via authenticated `POST /api/v1/events/ticket` (stored in Redis, consumed once by `GET /api/v1/events/stream?ticket=...`).

---

## 3. Health Data (PHI) Encryption & Crypto-Shredding

```mermaid
flowchart LR
    MK["Master Key (256-bit)\nSYC_MASTER_KEY_HEX\n(Env / KeyProvider)"]
    DEK["Unique Patient DEK (256-bit)\npatient_data_keys\n(AES-256-GCM Wrapped)"]
    PHI["Encrypted Patient Data\n• patient_profiles (name, phone, notes, history, allergies)\n• messages (patient <-> clinic chat)\n• consultant_messages (patient <-> guide)\n• concierge_turns (search history)"]
    Shred["1-Click GDPR Erasure\nPOST /api/v1/patients/me/forget\nDestroys Patient DEK ->\nAll Ciphertext Permanently Unreadable"]

    MK -->|Wraps / Unwraps| DEK
    DEK -->|AES-256-GCM + Unique IV + AAD| PHI
    Shred -.->|Crypto-Shreds| DEK
```

- **Authenticated Encryption (AEAD):** Every encrypted field/message uses **AES-256-GCM** with a fresh 96-bit IV, 128-bit auth tag, and Additional Authenticated Data (AAD) bound to the patient/field context to prevent ciphertext-swapping attacks.
- **Blind Indexing:** Email and E.164 phone lookups use keyed HMAC-SHA256 (`SYC_BLIND_INDEX_PEPPER_HEX`, enforced distinct from `SYC_MASTER_KEY_HEX` at boot).
- **Zero-PHI Logging:** Pino logger redacts `authorization`, `cookie`, `password`, `totpCode`, `refreshToken`, `*.email`, `*.phone`, and `*.medicalNotes` across all requests and errors.
- **Zero-PHI Transactional Emails:** Notification emails (Welcome, Post-Consultation Plan Ready, New Message) never include clinical notes, dental images, or prices — only a secure link back to the authenticated portal.

---

## 4. Multi-Tenant Database Isolation (`FORCE ROW LEVEL SECURITY`)

- **Dual Database Roles:**
  - `syc_migrator`: Schema owner used **only** during migrations/bootstrap.
  - `syc_app`: Runtime API role verified at server boot (`rolsuper = false`, `rolbypassrls = false`). Startup fails fast if `DATABASE_URL` ever connects as a superuser or `syc_migrator`.
- **Per-Transaction RLS Context (`withDbContext`):** Every query runs inside a transaction setting `SET LOCAL app.user_id`, `SET LOCAL app.user_role`, and `SET LOCAL app.clinic_id`.
- **Engine-Enforced Policies:**
  - A `CLINIC_ADMIN` / `CLINIC_STAFF` can **never** query, update, or enumerate another clinic's matches, offers, team members, credit ledger, or patient files — even if an application bug omitted a `WHERE clinic_id = ...` clause.
  - A `PATIENT` can only read/write their own profile, consents, matches, messages, and medical files.
- **Immutable Financial & Security Ledgers:** `credit_ledger` (B2B billing) and `audit_logs` enforce append-only integrity via database triggers/policies and `idempotency_key` uniqueness (`SELECT ... FOR UPDATE` atomic balance checks).

---

## 5. Medical File & Camera Upload Sanitization

1. **Upload Validation:** Strict MIME type allowlist (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`), magic-byte inspection (`LocalSafeScanner` + optional ClamAV profile), and file size caps.
2. **Full Pixel Re-Encoding (`sharp`):** Every uploaded dental photo or X-ray image is decoded to raw pixels and re-encoded server-side — **destroying 100% of EXIF/GPS camera metadata and any embedded polyglot payload**.
3. **PDF Sanitization Gate:** Rejects any PDF containing `/JavaScript`, `/JS`, `/OpenAction`, `/Launch`, or `/EmbeddedFile`.
4. **Private Bucket & 60s Signed URLs:** Medical files are stored in the private `syc-medical-vault` bucket (strictly separated from public marketing media) and accessed only via short-lived 60-second presigned URLs after verifying ownership or active `MEDICAL_FILE_ACCESS` + `CROSS_BORDER_TRANSFER_KVKK` consents.
5. **In-Chat Dental Camera Privacy:** Real-time alignment/sharpness/lighting analysis runs 100% on-device in a `160×120` `<canvas>` — zero video frames leave the phone until the patient taps capture, and camera tracks are immediately stopped on modal close / `visibilitychange`.

---

## 6. HTTP, CSP & Browser Hardening

| Header / Control | Configured Value | Protection |
| :--- | :--- | :--- |
| **`Content-Security-Policy`** | `default-src 'self'; script-src 'self' 'nonce-<random>' 'strict-dynamic'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests` | Blocks XSS, inline script injection, data exfiltration, and framing/clickjacking. |
| **`Strict-Transport-Security`** | `max-age=63072000; includeSubDomains; preload` | Forces HTTPS permanently across the domain. |
| **`Cross-Origin-Opener-Policy`** | `same-origin-allow-popups` | Isolates browsing context against Spectre/cross-window leaks while supporting OAuth flows. |
| **`Cross-Origin-Resource-Policy`** | `same-origin` | Prevents cross-origin resource embedding leaks. |
| **`Permissions-Policy`** | `camera=(self), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), accelerometer=(), gyroscope=()` | Allows only the same-origin dental camera; blocks all other sensors. |
| **`X-Frame-Options` / `X-Content-Type-Options`** | `DENY` / `nosniff` | Prevents clickjacking & MIME-sniffing attacks. |
| **`Cache-Control` (Private Routes)** | `no-store, no-cache, must-revalidate, private` on `/matches*`, `/vault`, `/settings*`, `/clinic-portal*`, `/guide-portal`, `/admin`, `/mfa*` | Prevents medical/B2B data from lingering in browser/proxy caches. |
| **PWA Service Worker (`/sw.js`)** | Explicitly bypasses `/api/*`, `/vault`, `/matches`, `/admin`, `/settings`, `/mfa` | Guarantees zero PHI or session responses ever enter CacheStorage. |
| **Security Disclosure** | `https://selectyourclinic.com/.well-known/security.txt` (RFC 9116) | Standard channel (`info@selectyourclinic.com`) for responsible vulnerability reports. |

---

## 7. STRIDE Threat Matrix & Controls

| Threat | Implemented Countermeasure |
| :--- | :--- |
| **Cross-Tenant IDOR (Clinic A reading Clinic B's leads)** | PostgreSQL `FORCE ROW LEVEL SECURITY` under `syc_app` + JWT `cid` claim verified against `clinic_members`. |
| **Medical File / EXIF GPS Leak** | `sharp` full pixel re-encoding + private `syc-medical-vault` + 60s presigned URLs + explicit per-clinic consent table. |
| **Pre-Consultation Price Scraping / Baiting** | Server-side `isMatchStatePricingUnlocked` blocks all price fields until `OFFER_SENT` / `CONSULTATION_BOOKED`; blurred UI uses synthetic placeholders only. |
| **Pay-to-Win Ranking Manipulation** | Hard-coded `suitability_score >= 60` gate and `boost_delta <= 10` cap + transparent `isFeaturedPartner` flag. |
| **Session Hijacking / Refresh Token Theft** | In-memory 10m EdDSA JWT + `__Host-` HttpOnly `SameSite=Strict` rotating cookie + `family_id` revocation on reuse. |
| **Credential Stuffing / Brute Force** | Argon2id (64 MiB) + Redis per-IP rate limiting + progressive blind-index account lockout + dummy hash timing equalization. |
| **Admin / Clinic Account Takeover** | Mandatory RFC 6238 2FA TOTP (`403 MFA_REQUIRED`), TOTP 90s replay guard, admin elevation restricted to `ADMIN_EMAILS` / `ADMIN_PHONES`, and Admin Force Sign-Out (`revoke-sessions`). |
| **Stripe Webhook Spoofing / Replay** | Real HMAC-SHA256 `Stripe-Signature` verification (`timingSafeEqual`), ±300s timestamp window, and `stripe_webhook_events` idempotency table. |
| **CSV Formula Injection in Admin Exports** | Leading `=`, `+`, `-`, `@`, `\t`, `\r` cells escaped in `apps/web/src/features/admin/csv.ts`. |
| **Production Misconfiguration Drift** | Fail-fast boot validator (`assertProductionEnvSafety`) refuses startup in `production` if `COOKIE_SECURE !== true`, weak/example keys, wildcard/localhost CORS, `BILLING_PROVIDER=mock`, or superuser DB role are detected; dev routes (`/openapi.json`, mock checkout) return `404`. |

---

## 8. GDPR Art. 9 & KVKK Compliance Controls

- **Explicit Registration Consents (Client + Server Enforced):** Account creation requires `ageConfirmed18Plus: true` ("I'm 18 or over") and `privacyConsentAccepted: true` (GDPR Art. 9 explicit consent to match and share anonymized clinical details, never contact details, per `/privacy`), plus optional marketing opt-in — all recorded with `consentPolicyVersion: "2026-01"` in `audit_logs`.
- **Per-Clinic Revocable Consents:** Patients grant and revoke `MEDICAL_FILE_ACCESS`, `CROSS_BORDER_TRANSFER_KVKK`, and `DIRECT_MESSAGING` per clinic inside `/vault` with hashed IP/User-Agent proof.
- **Navigation Cookie Transparency:** First-party GDPR Cookie Consent Banner (`syc_cookie_consent`, 180-day `SameSite=Lax; Secure`) offering *Accept all*, *Essential only*, and *Customize*, backed by public `/privacy`, `/security`, and `/cookies` pages.
- **Right to Erasure:** One-click cryptographic erasure (`POST /api/v1/patients/me/forget`) destroys the patient's DEK immediately.

---

## 9. Current Production Security Checklist

- **Active & Verified on `https://selectyourclinic.com`:** HTTPS/HSTS, CSP nonces, COOP/CORP, `Permissions-Policy`, `/.well-known/security.txt`, Neon Postgres `syc_app` RLS, Upstash Redis TLS, Google OAuth 2.0 (Production), Mandatory 2FA TOTP, Envelope Encryption, Zero-PHI PWA SW, Server-enforced GDPR consents, and 10-min GitHub Actions health monitoring.
- **Pending Optional Cloud Integrations (when ready):**
  1. Connect a dedicated private cloud S3 bucket (e.g., **Backblaze B2 EU Central** or **Cloudflare R2**) to Render's `S3_*` variables for durable production medical vault photo storage.
  2. Connect an SPF/DKIM-authenticated transactional SMTP provider (e.g., **Brevo** or **Resend**) to Render's `SMTP_*` variables to activate live Zero-PHI email alerts.
