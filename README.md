# SelectYourClinic — Choice, made clear.

The website is **already built and live** here: **https://selectyourclinic-web.onrender.com**

---

## How to Connect `selectyourclinic.com` on Dynadot (Takes 1 Minute — No Coding Needed)

Everything on the server side is already configured for **`selectyourclinic.com`**. You only need to paste **2 lines** into Dynadot:

1. Go to **[dynadot.com](https://www.dynadot.com)** and sign in.
2. In the left menu, click **My Domains** → **Manage Domains**.
3. Click **`selectyourclinic.com`**, then click **DNS Settings**.
4. In the dropdown at the top, choose **Dynadot DNS**.
5. Fill in these **exact 2 rows** (delete any old default/parking rows first):

### Row 1 — Under **Domain Record**
| Record Type | IP Address or Target Host |
| :--- | :--- |
| **`A`** | **`216.24.57.1`** |

### Row 2 — Under **Subdomain Records**
| Subdomain | Record Type | IP Address or Target Host |
| :--- | :--- | :--- |
| **`www`** | **`CNAME`** | **`selectyourclinic-web.onrender.com`** |

6. Click the **Save DNS** button at the bottom.
7. Wait **5–10 minutes** and open **https://selectyourclinic.com** — HTTPS security (the padlock icon) activates automatically!

> **Note:** On the free hosting tier, the first visit after 15 minutes of inactivity can take ~30 seconds to wake up the server, and then it runs fast.

---

<details>
<summary><strong>For Developers (Architecture, Full Deployment & Local Setup)</strong></summary>

### Production Stack
- **Frontend (`apps/web`):** Next.js 15 App Router on Render (`https://selectyourclinic-web.onrender.com`)
- **Backend API (`apps/api`):** Fastify v5 + Drizzle ORM on Render (`https://selectyourclinic-api.onrender.com`)
- **Database:** Neon Postgres (`FORCE ROW LEVEL SECURITY`, least-privilege `syc_app` role)
- **Cache / Rate-Limiting / SSE Tickets:** Upstash Redis (`eu-central-1`, TLS)

### Documentation
- **[Full Technical Deployment & Infrastructure Guide](./docs/DEPLOYMENT_HANDOFF.md)** (Render Blueprint, Neon Postgres, Upstash Redis, Cloudflare R2 medical vault, and EU VPS Docker + Caddy)
- **[System & Security Architecture](./docs/architecture/)**

### Local Development
```bash
cp .env.example .env
pnpm install
pnpm infra:up          # Postgres 16, Valkey 8, MinIO, Mailpit
pnpm db:migrate        # Run Drizzle + SQL RLS migrations
pnpm db:seed           # Seed 12 verified partner clinics
pnpm dev               # Start API (:3001) + Web (:3000)
```

</details>
