# syntax=docker/dockerfile:1
# Build from examples/: docker build -f examples/whoami/Dockerfile -t keyway-whoami examples
FROM node:24.20.0-alpine
WORKDIR /app
COPY --chown=root:root gateway-identity/verify-node.mjs ./gateway-identity/verify-node.mjs
COPY --chown=root:root whoami/server.ts whoami/page.ts whoami/verify.ts ./whoami/
ENV NODE_ENV=production PORT=8080
USER 65532:65532
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "whoami/server.ts"]
