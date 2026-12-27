# SelectYourClinic — Full Production Architecture

> **Live Domain:** `https://selectyourclinic.com`  
> **Repository:** `https://github.com/Woozie0/selectyourclinic`  
> **Model:** Asymmetric B2B2C Dental Marketplace (*"Choice, made clear."*) — 100% free for patients; verified multi-tenant clinics pay for B2B plans, lead credits, and strictly capped visibility boosts.

---

## 1. Live Cloud & Network Topology

SelectYourClinic runs on a **€0/month, zero-vendor-lock-in** cloud architecture with strict network, database, and storage isolation.

```mermaid
flowchart TD
    User["Patient / Clinic / Guide / Admin\n(Mobile PWA & Desktop Browser)"]
    DNS["Dynadot DNS\nA @ -> 216.24.57.1\nCNAME www -> selectyourclinic-web.onrender.com\nTXT Google Search Console"]
    Edge["Cloudflare / Render TLS 1.3 Edge\nHSTS Preload · 308 www -> apex"]

    subgraph WebLayer["Frontend Layer (Render: selectyourclinic-web)"]
        NextMW["Next.js 15 Middleware\nPer-request CSP Nonces · COOP/CORP\nPermissions-Policy: camera=(self)\nSame-Origin /api/v1/* & /health/* Proxy"]
        NextApp["Next.js 15 Standalone App\nReact 19 · Tailwind · Framer Motion\nLocal Figtree & Fraunces Fonts\nZero-PHI PWA Service Worker (/sw.js)"]
        SSEProxy["Unbuffered SSE Route Handler\n/api/v1/events/stream (ReadableStream)"]
    end

    subgraph ApiLayer["Backend Layer (Render: selectyourclinic-api)"]
        Fastify["Fastify v5 Modular Monolith\nZod Strict Input/Output Serialization\nPino Zero-PHI Log Redaction\nRFC 7807 Error Handler"]
        AuthMod["Auth & Security\nEdDSA JWT · Rotating __Host- Cookie\nGoogle OAuth 2.0 + PKCE + JWKS\nRFC 6238 2FA TOTP · Argon2id"]
        CoreMod["Core Business Modules\nExplainable Matching · Post-Consultation Offers\nEncrypted Chat + SSE · Concierge (pg_trgm)\nMedical Vault (sharp EXIF strip) · B2B Ledger\nAdmin Control Center (7 Modules)"]
    end

    subgraph DataLayer["Isolated Data & Services Layer"]
        Neon["Neon PostgreSQL 16 (production)\nLeast-privilege role: syc_app\nFORCE ROW LEVEL SECURITY\npg_trgm + GIN tsvector"]
        Upstash["Upstash Redis (eu-central-1, TLS rediss://)\nRate Limiting · Brute-Force Lockout\nSSE Single-Use Tickets · TOTP Anti-Replay\nGoogle OAuth PKCE State"]
        Vault["S3-Compatible StorageProvider\nPrivate Bucket: syc-medical-vault (60s signed URLs)\nPublic Media: Static /public-media/* (12 crisp logos + 2 videos)"]
        ExtAuth["Google OAuth 2.0 / OIDC JWKS\n& Optional SMTP Mailer"]
    end

    Monitor["GitHub Actions (Every 10 min)\nKeep-Alive & Uptime Health Monitor"]

    User --> DNS --> Edge --> NextMW
    NextMW --> NextApp
    NextMW --> SSEProxy
    NextMW -->|Same-Origin Proxy| Fastify
    SSEProxy -->|Unbuffered Stream| Fastify
    Fastify --> AuthMod & CoreMod
    CoreMod --> Neon
    AuthMod & CoreMod --> Upstash
    CoreMod --> Vault
    AuthMod --> ExtAuth
    Monitor -->|GET / & /health/ready| Edge
```

---

## 2. Monorepo Structure & Technology Stack

| Layer | Technology | Purpose & Key Design Decisions |
| :--- | :--- | :--- |
| **Monorepo** | `pnpm` + `Turborepo` | Shared TypeScript contracts across `@syc/shared-types`, `@syc/api`, `@syc/web`. |
| **Frontend (`apps/web`)** | Next.js 15 (`output: 'standalone'`), React 19, Tailwind CSS, Framer Motion | Double-layout responsive design (Desktop + Mobile), self-hosted `Figtree` + `Fraunces Italic` (`.woff2`), Ivory `#F3ECE1` / Evergreen `#1D3B2F` / Terracotta `#C4693F` design system, Zero-PHI PWA. |
| **Backend (`apps/api`)** | Fastify v5, `fastify-type-provider-zod`, Drizzle ORM, Node `node:crypto` | Zero native C++ crypto build dependencies; strict Zod response serialization guarantees no internal hashes, DEKs, or unauthorized PHI leak in JSON. |
| **Database** | Neon PostgreSQL 16 (`syc_migrator` + `syc_app`) | `syc_migrator` owns schema & migrations; runtime `syc_app` has `NOSUPERUSER NOBYPASSRLS` so `FORCE ROW LEVEL SECURITY` is enforced at the database engine level. |
| **Cache & Ephemeral State** | Upstash Redis (`ioredis` over `rediss://`) | Distributed rate limits, progressive login lockouts, TOTP replay guard (90s), single-use SSE tickets (30s), and single-use Google OAuth PKCE states (10m). |
| **Media & Vault** | `sharp` + S3-compatible `StorageProvider` | Full pixel re-encoding destroys 100% of EXIF/GPS & polyglot payloads; malicious PDF keywords (`/JavaScript`, `/OpenAction`, `/Launch`, `/EmbeddedFile`) rejected; 60s signed URLs. |

### Key Workspace Paths
- `apps/api/src/config/env.ts` — Zod env validation + fail-fast production guardrails (`COOKIE_SECURE`, secret entropy, CORS origins, `ADMIN_EMAILS`, `ADMIN_PHONES`).
- `apps/api/src/db/` — Drizzle schema (`schema.ts`), SQL RLS/trigger migrations (`001`–`007`), `withDbContext()` RLS transaction wrapper (`client.ts`), and idempotent production catalog bootstrap (`bootstrap-prod-db.ts`).
- `apps/api/src/modules/` — Modular domain plugins: `auth`, `patients`, `clinics`, `matching`, `concierge`, `messages`, `medical-files`, `billing`, `guides`, `events`, `admin`, `audit`.
- `apps/web/src/middleware.ts` — `www` → apex `308` redirect, per-request CSP nonces, COOP/CORP/HSTS/`Permissions-Policy`, `no-store` on private routes, and runtime `/api/v1/*` proxy.
- `apps/web/src/design-system/` — Brand components (`Button`, `Card`, `Badge`, `ClinicLogo`, `Modal`, `BottomSheet`, `VideoPlayer`, `Toast`, `Skeleton`).
- `apps/web/src/features/` — `dental-camera` (6-shot guided in-chat camera with haptic feedback) and `admin` (7-module executive console + CSV exporter).

---

## 3. Security & Compliance Architecture (GDPR Art. 9 + KVKK)

```mermaid
sequenceDiagram
    participant B as Browser (React Memory)
    participant N as Next.js Middleware
    participant A as Fastify API
    participant R as Upstash Redis
    participant P as Neon Postgres (syc_app + RLS)

    Note over B,P: 1. Authentication (Phone/Password or Google OAuth 2.0 + PKCE)
    B->>N: POST /api/v1/auth/login (or GET /auth/google/start)
    N->>A: Forward + X-Request-Id + x-syc-public-origin
    A->>R: Check rate limit & progressive account lockout
    A->>P: Verify Argon2id hash (or Google OIDC id_token via JWKS)
    A->>P: Create user_sessions row (SHA-256 refresh hash + family_id)
    A-->>B: Set-Cookie: __Host-syc_refresh (HttpOnly; Secure; SameSite=Strict) + 10m EdDSA Access JWT (in memory only)

    Note over B,P: 2. Privileged Role Gate (CLINIC_*, GUIDE, PLATFORM_ADMIN)
    A-->>B: If mfa === false -> 403 MFA_REQUIRED -> forced /mfa/setup or /mfa/challenge (RFC 6238 TOTP)

    Note over B,P: 3. Tenant-Isolated & Envelope-Encrypted Data Access
    B->>A: Authorization: Bearer <EdDSA JWT>
    A->>P: BEGIN; SET LOCAL app.user_id, app.user_role, app.clinic_id
    P-->>A: RLS enforces strict row isolation (Patient sees own rows; Clinic sees only own clinic_id)
    A->>A: Unwrap patient DEK via Master Key -> AES-256-GCM decrypt PHI
    A-->>B: Zod-filtered JSON response (zero raw keys/hashes/other tenants)
```

### Defense-in-Depth Controls
1. **Zero `localStorage` Tokens:** Short-lived (10 min) EdDSA JWTs live strictly in React memory; silent refresh uses `__Host-syc_refresh` HttpOnly cookies + `X-SYC-CSRF: 1` header. Reusing a rotated refresh token immediately revokes the entire `family_id` and logs `AUTH_TOKEN_REUSE_DETECTED`.
2. **Per-Patient Envelope Encryption & Crypto-Shredding:** Every patient has a unique Data Encryption Key (`patient_data_keys`) wrapped by the 256-bit Master Key (`SYC_MASTER_KEY_HEX`). Deleting an account shreds the DEK, rendering all encrypted identity fields, medical notes, and messages permanently unreadable.
3. **Blind Indexes:** Email and phone lookups use HMAC-SHA256 blind indexes (`SYC_BLIND_INDEX_PEPPER_HEX`) so plaintext contact details remain encrypted in `patient_profiles`.
4. **Server-Side Pricing Privacy:** `isMatchStatePricingUnlocked(state)` in `@syc/shared-types` enforces server-side that clinic prices are **never** returned on `/`, `/discover`, `/compare`, or `MATCHED` — only unlocking after consultation (`OFFER_SENT` / `CONSULTATION_BOOKED`). Pre-consultation UI displays a softly blurred synthetic placeholder (`BlurredPriceReveal`) with zero price data in the DOM.
5. **Anti Pay-to-Win Matching:** Suitability (0–100) is strictly clinical; B2B visibility boosts are hard-capped (`boost_delta <= 10`) and blocked for any clinic with `suitability_score < 60`.
6. **HTTP & Browser Hardening:** Per-request cryptographic CSP nonces (`strict-dynamic`), `Strict-Transport-Security` (preload), `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, `X-Content-Type-Options: nosniff`, `Permissions-Policy: camera=(self), microphone=(), geolocation=(), payment=()`, RFC 9116 `/.well-known/security.txt`, and server-enforced 18+ & GDPR Art. 9 registration consents.

---

## 4. Database Schema Overview (PostgreSQL 16 + RLS)

```mermaid
erDiagram
    users ||--o{ user_sessions : "has rotating sessions"
    users ||--o| user_totp_secrets : "has 2FA TOTP"
    users ||--o| patient_profiles : "patient identity (PHI)"
    users ||--o| clinic_members : "belongs to clinic"
    users ||--o| patient_guides : "human advisor"

    patient_profiles ||--|| patient_data_keys : "unique DEK (crypto-shred)"
    patient_profiles ||--o{ qualification_submissions : "4-step needs"
    patient_profiles ||--o{ matches : "discovers & matches"
    patient_profiles ||--o{ medical_files : "encrypted dental photos/X-rays"
    patient_profiles ||--o{ patient_consents : "revocable per-clinic consent"
    patient_profiles ||--o| concierge_threads : "encrypted AI-free search"

    clinics ||--o{ clinic_members : "staff & admins"
    clinics ||--o{ clinic_treatments : "stay, visits, aftercare, pricing"
    clinics ||--o{ clinic_accreditations : "verified credentials"
    clinics ||--o{ clinic_knowledge_entries : "pg_trgm + tsvector search"
    clinics ||--o{ clinic_subscriptions : "B2B tier (Verified/Growth/Priority)"
    clinics ||--o{ credit_ledger : "immutable B2B credit ledger"
    clinics ||--o{ visibility_boosts : "capped partner boosts"
    clinics ||--o{ matches : "receives matched patients"

    matches ||--o{ clinic_offers : "post-consultation plan & price"
    matches ||--o{ messages : "encrypted patient-clinic chat"
    patient_guides ||--o{ guide_assignments : "supports patients"
    guide_assignments ||--o{ consultant_messages : "encrypted guide chat"
```

---

## 5. End-to-End Application Surfaces

| Surface | Route(s) | Access & Core Capabilities |
| :--- | :--- | :--- |
| **Public Introduction & Legal** | `/`, `/privacy`, `/security`, `/cookies` | Distraction-free intro landing page (no top bar, no chat), 12 crisp official clinic logos marquee, scroll-triggered sticky signup button, 15s phone-first signup + live **Continue with Google**, GDPR 18+/privacy checkboxes, and Navigation Cookie Consent banner. |
| **Patient Experience** | `/discover`, `/matches`, `/matches/[matchId]`, `/compare`, `/vault`, `/consultant-chat`, `/settings/privacy` | Explainable clinic matching + Concierge search, blurred post-consultation pricing, **in-chat guided 6-shot dental camera** (with haptic feedback & EXIF stripping), pinch-to-zoom X-ray viewer, post-consultation **Visual Dental Plan (FDI arch map)**, step-by-step Care Journey Tracker, verified reviews, real-time SSE notifications, offline/online banner, 1-tap WhatsApp/copy invite share, and 1-click crypto-shredding erasure. |
| **Clinic B2B Portal** | `/clinic-portal/*` | Mandatory 2FA TOTP, strict multi-tenant RLS isolation, consent-gated patient files, structured offer submission (atomic `credit_ledger` debit), B2B plans/boosts, and Concierge knowledge editing. |
| **Patient Guide Console** | `/guide-portal` | Mandatory 2FA TOTP, encrypted consultant chat (`+90 551 995 44 39`), and patient assignment status management. |
| **Admin Control Center** | `/admin` | Gated strictly to **`mzrdwassim0@gmail.com`** & **`+905519954439`** + mandatory 2FA TOTP. Executive sidebar with 7 live modules: **Users/Roles/Force Sign-Out**, **Clinics CMS**, **B2B Credits**, **Concierge Knowledge Editor**, **Matches & Offers Pipeline**, **Guides Routing**, **System Health**, **Audit Logs**, and **CSV Exports**. |

---

## 6. SEO, PWA & €0/Month Operations

- **Technical SEO & Google Search Console:** Domain property `selectyourclinic.com` verified via Dynadot `TXT` record; live `/robots.txt`, `/sitemap.xml`, statically prerendered 1200×630 `/opengraph-image`, and CSP-nonce-signed Schema.org JSON-LD (`Organization` with 5 social `sameAs` links, `WebSite`, `MedicalWebPage`, `FAQPage`).
- **Installable Mobile PWA:** `manifest.webmanifest` (`display: standalone`) + Zero-PHI Service Worker (`/sw.js`) + smart Android/iOS install prompt (`PwaInstallPrompt`).
- **Automated Monitoring & Keep-Alive:** `.github/workflows/keep-alive-monitor.yml` pings `/`, `/health/ready`, and `/api/v1/clinics` every 10 minutes on GitHub Actions to keep free Render services warm and alert immediately on any failure.
- **Zero-PHI Transactional Mailer:** Branded editorial HTML + text templates ready in `apps/api/src/infra/mailer.ts` (Welcome, Post-Consultation Plan Revealed, New Encrypted Message) — non-blocking until `SMTP_HOST` is configured.
