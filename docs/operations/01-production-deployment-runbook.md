# SelectYourClinic — Production Deployment Runbook

This runbook covers two zero-lock-in deployment options: a single EU VPS (`docker-compose.prod.yml` + Caddy TLS + Cloudflare Free/R2) or free/low-cost managed tiers.

---

## Option A — Single EU VPS (Hetzner / Scaleway EU) + `docker-compose.prod.yml` (Recommended)

### 1. Provision Server & DNS
- Create an Ubuntu 24.04 / Debian 12 VPS in an EU region (e.g. Falkenstein / Helsinki / Paris).
- Point your domain (`selectyourclinic.com`, `www.selectyourclinic.com`) A/AAAA records to the VPS IP.
- Allow inbound TCP ports `80`, `443` (and SSH on a restricted IP/key). Bind Caddy (`80:8080`, `443:8443`) when running behind rootless/port-mapped firewall rules or reverse proxy.
- Configure SPF, DKIM, and DMARC records on your transactional SMTP domain (e.g. Postmark EU, Resend, Scaleway TEM).

### 2. Generate Production Secrets (Never Reuse `.env.example`)
Run locally to generate high-entropy secrets:

```bash
# 256-bit Master Key & Blind Index Pepper (64 hex chars each)
node -e "console.log('SYC_MASTER_KEY_HEX=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('SYC_BLIND_INDEX_PEPPER_HEX=' + require('crypto').randomBytes(32).toString('hex'))"

# Ed25519 Keypair for EdDSA JWT Access Tokens (Base64-encoded PEM)
node -e "
const { generateKeyPairSync } = require('crypto');
const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' }
});
console.log('JWT_ED25519_PRIVATE_KEY_B64=' + Buffer.from(privateKey).toString('base64'));
console.log('JWT_ED25519_PUBLIC_KEY_B64=' + Buffer.from(publicKey).toString('base64'));
"
```

Required production values in `.env.prod`:
- `NODE_ENV=production`
- `COOKIE_SECURE=true`
- `TRUST_PROXY=true`
- `CORS_ALLOWED_ORIGINS=https://selectyourclinic.com`
- `BILLING_PROVIDER=stripe`
- `STRIPE_SECRET_KEY=sk_live_...`
- `STRIPE_WEBHOOK_SECRET=whsec_...` (from Stripe Live webhook pointing to `https://selectyourclinic.com/api/v1/webhooks/stripe`)
- `SYC_CADDY_SITE=selectyourclinic.com`
- `SYC_CADDY_TLS=ops@selectyourclinic.com`
- Strong unique `POSTGRES_ADMIN_PASSWORD`, `SYC_MIGRATOR_PASSWORD`, `SYC_APP_PASSWORD`, `VALKEY_PASSWORD`, `MINIO_ROOT_PASSWORD`, `BACKUP_ENCRYPTION_KEY`.
- Optional private LLM Concierge endpoint: `CONCIERGE_LLM_BASE_URL`, `CONCIERGE_LLM_MODEL`, `CONCIERGE_LLM_API_KEY`, `CONCIERGE_LLM_TIMEOUT_MS=3800` (system seamlessly falls back to the grounded deterministic engine when omitted).

### 3. Deploy & Initialize Database + Media
1. Upload optimized public clinic logos & brand videos to your S3/R2 public bucket (`syc-public-media`), ensuring private medical vault bucket (`syc-medical-vault`) has public access blocked (`mc anonymous set none`) and versioning enabled.
2. Start the production stack:
   ```bash
   docker compose --env-file .env.prod -f infra/docker-compose.prod.yml up -d --build
   ```
3. Run schema & RLS migrations using `DATABASE_MIGRATOR_URL`:
   ```bash
   docker compose --env-file .env.prod -f infra/docker-compose.prod.yml exec api \
     node dist/db/migrate.js
   ```
   > Never run `db:seed` or `docs/dev-accounts.md` fixtures on production. Create real `PLATFORM_ADMIN` and initial `VERIFIED` clinics securely.
4. Verify:
   - `curl -fsS https://selectyourclinic.com/health/ready` returns `{"status":"ready","postgres":"up","valkey":"up"}`
   - `GET /openapi.json` returns `404`
   - `POST /api/v1/clinic-portal/billing/simulate-checkout` returns `404`
   - `GET /metrics` from public internet returns `403`.

### 4. Automated Encrypted Off-Site Backups
Schedule a daily cron job using `infra/scripts/backup-db.sh`, then replicate encrypted `.sql.gz.enc` + `.sha256` files to a separate EU object bucket (`rclone` / `s3`). Periodically test `infra/scripts/restore-db.sh` against an isolated database.

---

## Option B — Managed Low/Free-Tier Alternative (Zero Lock-In)
Because storage (`StorageProvider`), KMS (`KeyProvider`), billing (`BillingProvider`), and cache/DB use standard open protocols:
- **PostgreSQL 16 (with `pg_trgm` & custom roles):** Neon / Supabase / RDS EU (keep `syc_migrator` only for CI migrations and `syc_app` with `NOBYPASSRLS` for runtime `DATABASE_URL`).
- **Redis / Valkey:** Upstash TLS (`rediss://...`).
- **Object Storage:** Cloudflare R2 (two separate buckets: private `syc-medical-vault` + public `syc-public-media`; set `S3_ENDPOINT` & `MEDICAL_VAULT_PUBLIC_ORIGIN` for CSP `img-src`).
- **Compute:** Render / Fly.io / Cloud Run deploying `apps/api/Dockerfile` and `apps/web/Dockerfile` directly, setting `COOKIE_SECURE=true` and `TRUST_PROXY=true`.
