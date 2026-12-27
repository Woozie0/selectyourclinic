# SelectYourClinic

Patient platform and multi-tenant clinic portal for international dental care, running at [selectyourclinic.com](https://selectyourclinic.com).

## Stack

- **Web (`apps/web`):** Next.js 15 (standalone), React 19, Tailwind CSS, Framer Motion
- **API (`apps/api`):** Fastify 5, TypeScript, Zod, Drizzle ORM
- **Shared (`packages/shared-types`):** Shared types and match pricing state rules
- **Database:** PostgreSQL 16 (Neon) with Row-Level Security (`syc_app` runtime role, `syc_migrator` for migrations)
- **Cache:** Redis / Valkey (Upstash) for rate limits, lockouts, TOTP replay checks, OAuth state, and SSE tickets
- **Storage:** S3-compatible object storage (`syc-medical-vault` private bucket, static `/public-media` for clinic logos and videos)

## Running locally

Requires Node 22+, `pnpm`, and Docker.

```bash
cp .env.example .env
pnpm install
pnpm infra:up      # Postgres 16, Valkey 8, MinIO, Mailpit
pnpm db:migrate    # Drizzle + SQL RLS migrations
pnpm db:seed       # Seed 12 clinics and local dev accounts
pnpm dev           # API on :3001, Web on :3000
```

## Scripts

```bash
pnpm typecheck     # Type-check all workspace packages
pnpm build         # Build shared-types, api, and web
pnpm test          # Integration and security test suites
pnpm infra:down    # Stop local Docker services
```

## Docs

- [Documentation index](./docs/README.md)
- [Production architecture](./docs/architecture/LIVE-PRODUCTION-ARCHITECTURE.md)
- [Security architecture](./docs/architecture/LIVE-SECURITY-ARCHITECTURE.md)
- [Deployment handoff](./docs/DEPLOYMENT_HANDOFF.md)
- [Operations runbooks](./docs/operations/01-production-deployment-runbook.md)
