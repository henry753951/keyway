#!/usr/bin/env bash
# Runs the apps gateway end-to-end check (apps/api/test/apps-gateway.e2e.ts): the real API and
# agent processes against PostgreSQL from test/compose.yml, with the Traefik and nginx containers
# the check starts, restarts and removes itself.
#   scripts/test-e2e.sh                                       pinned Traefik (traefik:v3.7.13)
#   GATEWAY_E2E_TRAEFIK_IMAGE=traefik:v3.6.10 scripts/test-e2e.sh   the other supported Traefik
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/test-lib.sh
trap drop_test_databases EXIT

# The check's docker run would pull these with a short timeout; pull first, retrying blips.
traefik=${GATEWAY_E2E_TRAEFIK_IMAGE:-traefik:v3.7.13}
for image in "$traefik" nginx:1.28-alpine; do
  for attempt in 1 2 3; do
    docker image inspect "$image" >/dev/null 2>&1 && break
    docker pull -q "$image" >/dev/null && break
    [ "$attempt" = 3 ] && { echo "Could not pull $image" >&2; exit 1; }
    sleep $((attempt * 5))
  done
done

start_test_postgres
database="keyway_gateway_e2e_${test_run_id}_test"
create_migrated_database "$database"
DATABASE_URL=$(test_database_url "$database") KEYWAY_TEST_DATABASE=$database \
  node apps/api/test/apps-gateway.e2e.ts
