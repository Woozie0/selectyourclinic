# syntax=docker/dockerfile:1.7

FROM node:26-alpine AS base
RUN npm install -g pnpm@9.15.0

FROM base AS builder
WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared-types/package.json packages/shared-types/
COPY apps/api/package.json apps/api/
# Preserve workspace topology for clean lockfile install
COPY apps/web/package.json apps/web/

RUN pnpm install --frozen-lockfile

COPY packages/shared-types packages/shared-types
COPY apps/api apps/api

RUN pnpm --filter @syc/shared-types build && \
    pnpm --filter @syc/api build && \
    cp -r apps/api/src/db/migrations apps/api/dist/db/migrations && \
    cp -r apps/api/src/db/sql apps/api/dist/db/sql

RUN pnpm --filter @syc/api deploy --prod /prod/api && \
    mkdir -p /prod/api/dist && \
    cp -r apps/api/dist/* /prod/api/dist/ && \
    if [ -d /prod/api/node_modules/@syc/shared-types ]; then \
      rm -rf /prod/api/node_modules/@syc/shared-types && \
      mkdir -p /prod/api/node_modules/@syc/shared-types && \
      cp -r packages/shared-types/package.json packages/shared-types/dist /prod/api/node_modules/@syc/shared-types/; \
    fi

FROM node:26-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001

RUN addgroup -g 1001 -S syc && adduser -u 1001 -S -G syc syc
COPY --from=builder --chown=1001:1001 /prod/api ./

USER 1001:1001
EXPOSE 3001

HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/health/live').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/server.js"]
