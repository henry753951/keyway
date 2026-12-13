#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# The hosted Linux image omits xmllint. Use the same validator as the API image.
if ! command -v xmllint >/dev/null && [[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_OS:-}" == Linux && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]; then
  sudo apt-get update -qq
  sudo apt-get install -y --no-install-recommends libxml2-utils
fi
command -v xmllint >/dev/null || { echo "CI requires xmllint (libxml2-utils)" >&2; exit 1; }
export KEYWAY_TEST_PROJECT="keyway-ci-$$"
trap 'docker compose -p "$KEYWAY_TEST_PROJECT" -f test/compose.yml down --volumes >/dev/null' EXIT
bun install --frozen-lockfile
bun run db:generate
bun run check
bun run build
bun apps/dashboard/test/shared-surfaces.ts
bun run test:integration
for version in v3.7.13 v3.6.10; do
  GATEWAY_E2E_TRAEFIK_IMAGE="traefik:$version" bun run test:e2e
done
