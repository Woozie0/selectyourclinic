# SelectYourClinic — Production Deployment & Domain Handoff Guide (`selectyourclinic.com`)

This guide contains everything needed to connect **`selectyourclinic.com`** (registered on **Dynadot**) to SelectYourClinic — either by pointing DNS to the **already-live production stack** (30 seconds) or by deploying a **brand-new independent production stack** from scratch.

---

## Option A — Fastest: Point `selectyourclinic.com` to the Already-Live Stack (30 Seconds)

The full production stack is **already deployed and verified** (EU Frankfurt):
- **Frontend (`apps/web`):** `https://selectyourclinic-web.onrender.com`
- **Backend API (`apps/api`):** `https://selectyourclinic-api.onrender.com`
- **Database:** Neon Postgres (`production` branch, `syc_app` with `FORCE ROW LEVEL SECURITY`, all 12 verified partner clinics seeded)
- **Redis:** Upstash Redis (`eu-central-1`, TLS `rediss://`)
- **Custom domains already attached on Render:** `selectyourclinic.com` (apex) + `www.selectyourclinic.com` (automatic `308` redirect to `https://selectyourclinic.com` + automatic free Let's Encrypt TLS 1.3 certificate)

### Exact Dynadot DNS Records to Add

Log in to **Dynadot → My Domains → `selectyourclinic.com` → DNS Settings → Dynadot DNS**, and save these **2 records**:

| Dynadot Section | Record Type | Host / Subdomain | Value / Target |
| :--- | :--- | :--- | :--- |
| **Domain Record** | **`A`** | `@` *(root `selectyourclinic.com`)* | **`216.24.57.1`** |
| **Subdomain Records** | **`CNAME`** | **`www`** | **`selectyourclinic-web.onrender.com`** |

Wait 2–10 minutes for DNS propagation; Render will automatically verify ownership and issue the HTTPS TLS certificate for both `selectyourclinic.com` and `www.selectyourclinic.com`.

Then run the verification checks in [Section 4](#4-post-launch-verification-commands) below.

---

## Option B — Deploy an Independent Full Stack from Scratch (Free Cloud: Render + Neon + Upstash)

If you want to host everything under your own cloud accounts:

### 1. Provision Neon Postgres (Free, EU Frankfurt)
1. Create a free project on [Neon Console](https://console.neon.tech) in **EU Frankfurt (`eu-central-1`)**.
2. Copy the **Direct (non-pooled)** connection string (`POSTGRES_ADMIN_URL`, without `-pooler` in the hostname) and the **Pooled** connection string (`-pooler`).
3. Generate all strong production secrets locally (never commit them to Git):

```bash
node -e '
const crypto = require("node:crypto");
const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
console.log("SYC_MASTER_KEY_HEX=" + crypto.randomBytes(32).toString("hex"));
console.log("SYC_BLIND_INDEX_PEPPER_HEX=" + crypto.randomBytes(32).toString("hex"));
console.log("JWT_ED25519_PRIVATE_KEY_B64=" + Buffer.from(privateKey.export({ type: "pkcs8", format: "pem" })).toString("base64"));
console.log("JWT_ED25519_PUBLIC_KEY_B64=" + Buffer.from(publicKey.export({ type: "spki", format: "pem" })).toString("base64"));
console.log("SYC_MIGRATOR_PASSWORD=SycMig_" + crypto.randomBytes(18).toString("base64url"));
console.log("SYC_APP_PASSWORD=SycApp_" + crypto.randomBytes(18).toString("base64url"));
console.log("METRICS_TOKEN=" + crypto.randomBytes(24).toString("hex"));
console.log("STRIPE_WEBHOOK_SECRET=whsec_" + crypto.randomBytes(24).toString("hex"));
'
```

4. Bootstrap the least-privilege PostgreSQL roles (`syc_migrator` + unprivileged `syc_app` with `NOSUPERUSER NOBYPASSRLS`), run all Drizzle + SQL `FORCE ROW LEVEL SECURITY` migrations (`001`–`007`), and seed the 12 verified partner clinics:

```bash
pnpm install --frozen-lockfile
POSTGRES_ADMIN_URL="<neon-direct-owner-url>" \
SYC_MIGRATOR_PASSWORD="<generated-syc-migrator-password>" \
SYC_APP_PASSWORD="<generated-syc-app-password>" \
SYC_BLIND_INDEX_PEPPER_HEX="<generated-pepper-hex>" \
pnpm --filter @syc/api exec tsx src/db/bootstrap-prod-db.ts
```

5. Construct your two runtime connection strings from Neon's URLs:
   - **`DATABASE_URL`**: Neon **pooled (`-pooler`)** URL with username **`syc_app`** and `SYC_APP_PASSWORD`
   - **`DATABASE_MIGRATOR_URL`**: Neon **direct (non-pooled)** URL with username **`syc_migrator`** and `SYC_MIGRATOR_PASSWORD`

### 2. Provision Upstash Redis (Free, EU Frankfurt)
1. Create a free Redis database on [Upstash Console](https://console.upstash.com) in **EU Frankfurt (`eu-central-1`)**.
2. Copy the TLS TCP connection string (`rediss://default:<password>@<host>.upstash.io:6379`) as **`REDIS_URL`**.

### 3. Optional: Medical File Vault Storage (Cloudflare R2 — Free 10 GB)
For encrypted patient dental photo & X-ray uploads (`/vault` & in-chat camera):
1. Create a **private** Cloudflare R2 bucket named `syc-medical-vault` (zero egress fees).
2. Set on `selectyourclinic-api`:
   - `S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`
   - `S3_REGION=auto`
   - `S3_FORCE_PATH_STYLE=false`
   - `S3_MEDICAL_BUCKET=syc-medical-vault`
   - `S3_ACCESS_KEY=<r2-access-key>`
   - `S3_SECRET_KEY=<r2-secret-key>`
3. Set on `selectyourclinic-web`:
   - `MEDICAL_VAULT_PUBLIC_ORIGIN=https://<exact-origin-of-presigned-download-urls>` *(required so inline chat photo thumbnails pass strict CSP `img-src`)*

> If you haven't created R2 yet, you can still boot `selectyourclinic-api` with placeholder `S3_ENDPOINT=https://s3.eu-central-1.amazonaws.com` and `S3_ACCESS_KEY=placeholder` / `S3_SECRET_KEY=placeholder`, and add R2 later when ready for live photo uploads.

### 4. Deploy Both Services on Render via 1-Click Blueprint (`render.yaml`)
1. Go to [Render Blueprints](https://dashboard.render.com/blueprints) → **New Blueprint Instance** → connect this GitHub repository (`main` branch).
2. Render automatically reads [`render.yaml`](../render.yaml) and provisions both:
   - **`selectyourclinic-api`** (`apps/api/Dockerfile`, healthcheck `/health/ready`)
   - **`selectyourclinic-web`** (`apps/web/Dockerfile`, Next.js 15 standalone + all 12 static clinic logos & 2 optimized videos)
3. Fill in the prompted `sync: false` environment variables:
   - On **`selectyourclinic-api`**: `DATABASE_URL`, `DATABASE_MIGRATOR_URL`, `POSTGRES_ADMIN_URL`, `SYC_MIGRATOR_PASSWORD`, `SYC_APP_PASSWORD`, `REDIS_URL`, `SYC_MASTER_KEY_HEX`, `SYC_BLIND_INDEX_PEPPER_HEX`, `JWT_ED25519_PRIVATE_KEY_B64`, `JWT_ED25519_PUBLIC_KEY_B64`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `METRICS_TOKEN`, `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`.
   - On **`selectyourclinic-web`**: set `API_INTERNAL_URL` to your deployed Render API URL (e.g. `https://selectyourclinic-api.onrender.com`).
4. In Render → **`selectyourclinic-web` → Settings → Custom Domains** → add **`selectyourclinic.com`** (Render also attaches `www.selectyourclinic.com` automatically).
5. Add the 2 Dynadot DNS records from [Option A](#exact-dynadot-dns-records-to-add) (`A` `@` → `216.24.57.1`, `CNAME` `www` → `<your-web-service>.onrender.com`).

---

## Option C — Single EU VPS Production Stack (Zero Cold Starts, ~€4/mo)

For always-on 24/7 production with zero free-tier sleep (e.g. Hetzner Cloud CX22 in Falkenstein/Nuremberg, Ubuntu 24.04 + Docker):

1. Point Dynadot DNS to your VPS IPv4:
   - **`A`** | `@` | `<VPS_IP>`
   - **`A`** | `www` | `<VPS_IP>`
2. On the VPS:
   ```bash
   git clone <repo-url> selectyourclinic && cd selectyourclinic
   cp .env.example .env.prod
   # Edit .env.prod with strong generated secrets, COOKIE_SECURE=true, CORS_ALLOWED_ORIGINS=https://selectyourclinic.com
   docker compose --env-file .env.prod -f infra/docker-compose.prod.yml up -d --build
   ```
3. [`infra/Caddyfile`](../infra/Caddyfile) automatically provisions TLS 1.3 certificates for `selectyourclinic.com`, redirects `www.selectyourclinic.com` → `https://selectyourclinic.com` (`308`), and keeps Postgres, Valkey, MinIO, and Fastify isolated on a private Docker network.

---

## 3. Production Security Checklist (Enforced Fail-Fast at Boot)

`apps/api` refuses to start in `NODE_ENV=production` if any of these are misconfigured:
- **`DATABASE_URL`** must connect as unprivileged **`syc_app`** (`rolsuper = false`, `rolbypassrls = false`) — never `postgres`, `neondb_owner`, or `syc_migrator`.
- **`COOKIE_SECURE=true`** (`__Host-syc_refresh` HttpOnly SameSite=Strict cookie over HTTPS).
- **`CORS_ALLOWED_ORIGINS`** must never contain `*` or `localhost` (set to `https://selectyourclinic.com`).
- **`BILLING_PROVIDER=stripe`** (`mock` is blocked in production).
- **Secrets:** `SYC_MASTER_KEY_HEX` (64 hex chars), `SYC_BLIND_INDEX_PEPPER_HEX` (64 hex chars, distinct from master key), `JWT_ED25519_PRIVATE_KEY_B64` / `JWT_ED25519_PUBLIC_KEY_B64` (Ed25519 keypair), `STRIPE_WEBHOOK_SECRET`.
- **Browser Headers (`apps/web/src/middleware.ts`):** per-request CSP nonces, `Permissions-Policy: camera=(self), microphone=(), geolocation=(), payment=()` (required for the in-chat dental camera), `HSTS`, `X-Frame-Options: DENY`.

---

## 4. Post-Launch Verification Commands

Once DNS has propagated, run these checks to confirm everything is live and hardened:

```bash
# 1. Verify www -> apex 308 permanent redirect
curl -sS -I https://www.selectyourclinic.com | head -n 5

# 2. Verify HTTPS 200, CSP nonce, HSTS, and Permissions-Policy: camera=(self)
curl -sS -I https://selectyourclinic.com | grep -iE "http/|content-security-policy|permissions-policy|strict-transport-security|x-frame-options"

# 3. Verify API + Neon Postgres + Upstash Redis readiness
curl -sS https://selectyourclinic.com/health/ready
# Expected: {"status":"ready","postgres":"up","valkey":"up"}

# 4. Verify 12 verified clinics load with pre-match pricing locked (no euro prices leaked)
curl -sS https://selectyourclinic.com/api/v1/clinics | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); console.log({ count: d.items?.length, pricingLocked: d.items?.[0]?.pricingLocked, leakedPrices: JSON.stringify(d).includes("priceMinEur") });'
# Expected: { count: 12, pricingLocked: true, leakedPrices: false }
```
