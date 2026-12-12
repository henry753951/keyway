#!/usr/bin/env bash
# Runs the API integration tests against throwaway PostgreSQL (and RustFS) from test/compose.yml.
#   scripts/test-integration.sh                       every *.integration.ts
#   scripts/test-integration.sh oidc-flow saml-flow   only these
#   scripts/test-integration.sh -j 4 …                at most 4 files at once
#                                                     (default KEYWAY_TEST_JOBS, else CPUs up to 8)
# The committed migrations are applied once to a template; every file then gets its own copy,
# named in DATABASE_URL and KEYWAY_TEST_DATABASE, so files run in parallel and each starts empty.
# The copies are dropped at the end; the containers keep running for the next run.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/test-lib.sh

jobs=${KEYWAY_TEST_JOBS:-}
names=()
while [ "$#" -gt 0 ]; do
  case $1 in
    -j) jobs=$2; shift 2 ;;
    -j*) jobs=${1#-j}; shift ;;
    -h | --help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) names+=("$1"); shift ;;
  esac
done
if [ -z "$jobs" ]; then
  jobs=$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)
  [ "$jobs" -gt 8 ] && jobs=8
fi
case $jobs in '' | *[!0-9]* | 0) echo "-j needs a positive number" >&2; exit 2 ;; esac

files=()
if [ "${#names[@]}" -gt 0 ]; then
  for name in "${names[@]}"; do
    file="apps/api/test/${name%.integration.ts}.integration.ts"
    [ -f "$file" ] || { echo "No such integration test: $file" >&2; exit 2; }
    files+=("$file")
  done
else
  files=(apps/api/test/*.integration.ts)
fi

[ "$jobs" -gt "${#files[@]}" ] && jobs=${#files[@]}

started=$(date +%s)
tmp=${TMPDIR:-/tmp}
logs=$(mktemp -d "${tmp%/}/keyway-integration.XXXXXX")
cleanup() {
  drop_test_databases
  [ -f "$logs/keep" ] || rm -rf "$logs"
}
trap cleanup EXIT

start_test_postgres
for file in "${files[@]}"; do
  if grep -q S3_ENDPOINT "$file"; then start_test_s3; break; fi
done

template="keyway_template_${test_run_id}_test"
create_migrated_database "$template"
creates=()
for file in "${files[@]}"; do
  slug=$(basename "$file" .integration.ts | tr - _)
  database="keyway_${slug}_${test_run_id}_test"
  creates+=(-c "CREATE DATABASE $database TEMPLATE $template")
  test_databases+=("$database")
  echo "$file $database" >>"$logs/plan"
done
test_psql "${creates[@]}"

# One file: its own database (and S3 only if it reads S3_ENDPOINT), output kept in $logs.
run_file() {
  local file=$1 database=$2 name status begin s3=()
  name=$(basename "$file")
  begin=$(date +%s)
  if grep -q S3_ENDPOINT "$file"; then
    while IFS= read -r line; do s3+=("$line"); done < <(test_s3_env)
  fi
  if env ${s3[@]+"${s3[@]}"} DATABASE_URL="$(test_database_url "$database")" \
    KEYWAY_TEST_DATABASE="$database" node "$file" >"$logs/$name.log" 2>&1; then
    status=ok
  else
    status=FAILED
  fi
  echo "$status" >"$logs/$name.status"
  printf '%-45s %-6s %4ss\n' "$name" "$status" $(($(date +%s) - begin))
}
export -f run_file test_database_url test_s3_env
export logs
echo "${#files[@]} files, $jobs at a time"
xargs -P "$jobs" -L 1 bash -c 'run_file "$1" "$2"' _ <"$logs/plan"

failed=()
for file in "${files[@]}"; do
  name=$(basename "$file")
  [ "$(cat "$logs/$name.status" 2>/dev/null)" = ok ] || failed+=("$name")
done
if [ "${#failed[@]}" -gt 0 ]; then
  touch "$logs/keep"
  for name in "${failed[@]}"; do
    echo
    echo "── $name (last 60 lines; full log $logs/$name.log)"
    tail -60 "$logs/$name.log" 2>/dev/null | sed 's/^/    /'
  done
  echo
  echo "Failed: ${failed[*]}"
  exit 1
fi
echo "All ${#files[@]} integration test files passed in $(($(date +%s) - started))s."
echo "Containers keep running for the next run: docker compose -p $KEYWAY_TEST_PROJECT -f test/compose.yml down"
