# syntax=docker/dockerfile:1.7

FROM node:26-alpine AS base
RUN npm install -g pnpm@9.15.0

FROM base AS builder
WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared-types/package.json packages/shared-types/
COPY apps/web/package.json apps/web/
COPY apps/api/package.json apps/api/

RUN pnpm install --frozen-lockfile

COPY packages/shared-types packages/shared-types
COPY apps/web apps/web
COPY infra/media-dist infra/media-dist

ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @syc/shared-types build && \
    pnpm --filter @syc/web build

FROM node:26-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

RUN addgroup -g 1001 -S syc && adduser -u 1001 -S -G syc syc

COPY --from=builder --chown=1001:1001 /repo/apps/web/.next/standalone ./
COPY --from=builder --chown=1001:1001 /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=1001:1001 /repo/apps/web/public ./apps/web/public
COPY --from=builder --chown=1001:1001 /repo/infra/media-dist/clinic-logos ./apps/web/public/public-media/clinics/logos
COPY --from=builder --chown=1001:1001 /repo/infra/media-dist/logo-animation* ./apps/web/public/public-media/brand/
COPY --from=builder --chown=1001:1001 /repo/infra/media-dist/marketing-video* ./apps/web/public/public-media/brand/

USER 1001:1001
EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=4s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/web/server.js"]
