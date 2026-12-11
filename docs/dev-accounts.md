# SelectYourClinic — Local Development Accounts (`db:seed`)

> **SECURITY NOTICE:** These credentials are seeded exclusively by `apps/api/src/db/seed.ts` for local development and automated test suites (`NODE_ENV !== 'production'`). Never run `db:seed` against a staging or production database, and ensure `docs/dev-accounts.md` is excluded from production container builds.

All seeded accounts share the local development password:

- **Password:** `SeedDevPassword!2026`

## 1. Privileged Portals (Mandatory TOTP 2FA Enforced)

On first sign-in at `/login`, accounts with privileged roles (`CLINIC_ADMIN`, `CLINIC_STAFF`, `PATIENT_GUIDE`, `PLATFORM_ADMIN`) are automatically redirected to `/mfa/setup` (offline pure-SVG QR code + 8 one-time backup codes) or `/mfa/challenge` once enrolled.

| Role | Name / Tenant | Email | Clinic Slug | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **`CLINIC_ADMIN`** | **Clinique A — Hospitadent Dental Group** | `admin@hospitadent.local` | `hospitadent-bakirkoy` | Tier `GROWTH`, 20 initial credits, matched lead (`Claire Moreau`), full B2B billing + knowledge base access |
| **`CLINIC_STAFF`** | **Clinique A — Hospitadent Dental Group** | `staff@hospitadent.local` | `hospitadent-bakirkoy` | Operational staff: matches, offers, consented medical download, encrypted chat; blocked (`403`) on B2B billing & knowledge mutations |
| **`CLINIC_ADMIN`** | **Clinique B — Dentakay** | `admin@clinic-alder.local` | `dentakay-sisli` | Multi-tenant isolation counterpart: sees only `Lukas Weber` (+ active file consent), 0 visibility into Hospitadent leads/ledger |
| **`CLINIC_ADMIN`** | **Natural Clinic** | `admin@clinic-birch.local` | `natural-clinic-kadikoy` | Additional clinic admin for matching/offer tests |
| **`CLINIC_ADMIN`** | **DentSpa** | `admin@clinic-cedar.local` | `dentspa-besiktas` | Additional clinic admin (`VENEERS_CROWNS` focus) |
| **`PATIENT_GUIDE`** | **Elif · Patient guide** | `elif@selectyourclinic.local` | — | Multilingual human Patient Guide (`en`, `de`, `tr`), assigned to `Lukas Weber` & `Sofia Benali` (`NOT_SURE_YET`) |
| **`PLATFORM_ADMIN`** | **Platform Security & Verification** | `admin@selectyourclinic.local` | — | Verification moderation (`PENDING` / `VERIFIED` / `SUSPENDED`) and read-only `audit_logs` console (`/admin`) |

## 2. Patient Accounts (2FA Optional)

| Role | Patient | Email | Notes |
| :--- | :--- | :--- | :--- |
| **`PATIENT`** | **Lukas Weber (`DE`)** | `lukas.weber@patient.local` | Matched with `Dentakay` (`MEDICAL_FILE_ACCESS` + `CROSS_BORDER_TRANSFER_KVKK` active, sample X-ray in Vault) & assigned to Elif |
| **`PATIENT`** | **Claire Moreau (`FR`)** | `claire.moreau@patient.local` | Qualification `NOT_SURE_YET`, matched with `Hospitadent Dental Group` (no file consent granted yet) |
| **`PATIENT`** | **Sofia Benali (`FR`)** | `sofia.benali@patient.local` | Qualification `NOT_SURE_YET` with mild dental anxiety, matched with `Hospitadent` & assigned to Elif |
