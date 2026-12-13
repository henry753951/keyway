# syntax=docker/dockerfile:1
FROM oven/bun:1.4.4 AS bun
FROM node:24.20.0-bookworm-slim AS dependencies
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/dashboard/package.json ./apps/dashboard/package.json
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile

FROM dependencies AS build
COPY prisma.config.ts tsconfig.json ./
COPY prisma/ ./prisma/
COPY packages/ ./packages/
COPY examples/gateway-identity/verify.go examples/gateway-identity/verify-node.mjs examples/gateway-identity/verify.py ./examples/gateway-identity/
COPY apps/api/src/ ./apps/api/src/
COPY apps/dashboard/src/ ./apps/dashboard/src/
COPY apps/dashboard/public/ ./apps/dashboard/public/
COPY apps/dashboard/index.html apps/dashboard/tsconfig.json apps/dashboard/vite.config.ts ./apps/dashboard/
ARG VITE_OIDC_ISSUER_ORIGIN
ARG VITE_SAML_ISSUER_ORIGIN
ARG VITE_KEYWAY_SOURCE_URL=https://github.com/henry753951/keyway
RUN bun run db:generate && bun run build

FROM node:24.20.0-bookworm-slim AS api
RUN apt-get update && apt-get install -y --no-install-recommends libxml2-utils openssl && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
# The API and gateway agent report this non-secret release identifier.
ARG KEYWAY_VERSION=local
ENV NODE_ENV=production HOST=0.0.0.0 KEYWAY_VERSION=$KEYWAY_VERSION
COPY LICENSE /app/LICENSE
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/apps/api ./apps/api
COPY --from=build --chown=node:node /app/packages ./packages
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --from=build --chown=node:node /app/package.json /app/prisma.config.ts ./
# The same image runs the gateway agent; new volumes take these owners.
RUN mkdir -p /etc/traefik/dynamic /var/lib/gateway-agent \
  && chown node:node /etc/traefik/dynamic /var/lib/gateway-agent
USER node
EXPOSE 3001 3002 3003
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s CMD node -e 'fetch("http://127.0.0.1:3001/health").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))'
CMD ["bun", "run", "start:api"]

FROM nginx:1.28-alpine AS dashboard
COPY LICENSE /usr/share/nginx/html/keyway-license.txt
COPY --from=build /app/apps/dashboard/dist /usr/share/nginx/html
COPY deploy/dashboard.conf /etc/nginx/conf.d/default.conf
HEALTHCHECK --interval=10s --timeout=5s CMD wget -qO- http://127.0.0.1/healthz || exit 1
