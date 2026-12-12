# Sourced by test-integration.sh and test-e2e.sh: the throwaway services in test/compose.yml and
# the databases one run creates in them. Works with macOS's bash 3.2.

export KEYWAY_TEST_PROJECT=${KEYWAY_TEST_PROJECT:-keyway-test}
export KEYWAY_TEST_PASSWORD=integration-only-password
export OTP_SECRET=integration-only-otp-secret-at-least-32-chars
export PUBLIC_ORIGIN=http://localhost:5174

test_compose() { docker compose -p "$KEYWAY_TEST_PROJECT" -f test/compose.yml "$@"; }
test_psql() { test_compose exec -T postgres psql -v ON_ERROR_STOP=1 -q -U keyway -d postgres "$@"; }

# Starts (or reuses) PostgreSQL and exports the loopback port Docker picked.
start_test_postgres() {
  test_compose up -d --wait postgres >/dev/null 2>&1 || test_compose up -d --wait postgres
  KEYWAY_TEST_PG_PORT=$(test_compose port postgres 5432)
  export KEYWAY_TEST_PG_PORT=${KEYWAY_TEST_PG_PORT##*:}
}

# Starts (or reuses) RustFS; test_s3_env prints the settings for the tests that use it.
start_test_s3() {
  test_compose up -d s3 >/dev/null 2>&1 || test_compose up -d s3
  local port
  port=$(test_compose port s3 9000)
  port=${port##*:}
  for _ in $(seq 1 60); do
    if curl -s -o /dev/null "http://127.0.0.1:$port/"; then
      export KEYWAY_TEST_S3_PORT=$port
      return 0
    fi
    sleep 1
  done
  test_compose logs --tail 20 s3 >&2
  echo "RustFS did not answer on 127.0.0.1:$port" >&2
  return 1
}
test_s3_env() {
  printf '%s\n' "S3_ENDPOINT=http://127.0.0.1:$KEYWAY_TEST_S3_PORT" S3_REGION=us-east-1 \
    S3_ACCESS_KEY_ID=keyway-test "S3_SECRET_ACCESS_KEY=$KEYWAY_TEST_PASSWORD"
}

test_database_url() { echo "postgresql://keyway:$KEYWAY_TEST_PASSWORD@127.0.0.1:$KEYWAY_TEST_PG_PORT/$1"; }

# Names unique to this run, so runs and files never share a database.
test_run_id=$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')
test_databases=()
drop_test_databases() {
  [ "${#test_databases[@]}" -gt 0 ] || return 0
  local args=()
  for name in "${test_databases[@]}"; do args+=(-c "DROP DATABASE IF EXISTS $name WITH (FORCE)"); done
  test_psql "${args[@]}" >/dev/null 2>&1 || true
}

# Creates an empty database and applies the committed migrations to it.
create_migrated_database() {
  test_psql -c "CREATE DATABASE $1"
  test_databases+=("$1")
  local output
  if ! output=$(DATABASE_URL=$(test_database_url "$1") bunx prisma migrate deploy 2>&1); then
    printf '%s\n' "$output" >&2
    return 1
  fi
}
