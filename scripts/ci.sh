#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export KEYWAY_TEST_PROJECT="keyway-ci-$$"
trap 'docker compose -p "$KEYWAY_TEST_PROJECT" -f test/compose.yml down --volumes >/dev/null' EXIT
bun install --frozen-lockfile
bun run db:generate
bun run check
bun run build
bun run test:integration
for version in v3.7.13 v3.6.10; do
  GATEWAY_E2E_TRAEFIK_IMAGE="traefik:$version" bun run test:e2e
done
