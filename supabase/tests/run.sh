#!/usr/bin/env bash
# Runs the database tests on plain Postgres: for each *_test.sql file, a fresh database gets the Supabase
# stand-ins (supabase_stubs.sql), every migration in order, then the test file. Any failure stops the run.
#
#   bash supabase/tests/run.sh                  # uses $DATABASE_URL, or a running local server, or starts a
#                                               # throwaway server (needs initdb/pg_ctl, e.g. PostgreSQL 16)
#   bash supabase/tests/run.sh rls_test.sql     # one file
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"

find_bin() {
  command -v "$1" 2>/dev/null && return
  for d in /usr/lib/postgresql/*/bin /opt/homebrew/opt/postgresql@*/bin /usr/local/opt/postgresql@*/bin; do
    [ -x "$d/$1" ] && { echo "$d/$1"; return; }
  done
  return 1
}
PSQL="$(find_bin psql)" || { echo "psql not found: install PostgreSQL 16 client tools" >&2; exit 2; }

tmp=""
cleanup() { if [ -n "$tmp" ]; then "$PG_CTL" -D "$tmp/data" -m fast stop >/dev/null 2>&1 || true; rm -rf "$tmp"; fi; }
trap cleanup EXIT

if [ -z "${DATABASE_URL:-}" ]; then
  if "$PSQL" -d postgres -Atqc 'select 1' >/dev/null 2>&1; then
    DATABASE_URL="postgresql:///postgres"
  else
    INITDB="$(find_bin initdb)" || { echo "No database: set DATABASE_URL or install PostgreSQL server tools" >&2; exit 2; }
    PG_CTL="$(find_bin pg_ctl)"
    tmp="$(mktemp -d)"
    "$INITDB" -D "$tmp/data" -U postgres -A trust >/dev/null
    port=$((20000 + RANDOM % 20000))
    "$PG_CTL" -D "$tmp/data" -o "-p $port -k $tmp -c listen_addresses=''" -l "$tmp/log" -w start >/dev/null
    DATABASE_URL="postgresql://postgres@/postgres?host=$tmp&port=$port"
    echo "started a throwaway Postgres on port $port"
  fi
fi

tests=("$@")
[ ${#tests[@]} -eq 0 ] && tests=($(cd "$here" && ls *_test.sql))

failed=0
for t in "${tests[@]}"; do
  db="cohort_test_$$_$(basename "$t" .sql)"
  "$PSQL" "$DATABASE_URL" -qc "drop database if exists $db" -c "create database $db" >/dev/null
  url="${DATABASE_URL%%\?*}"; url="${url%/*}/$db"; [[ "$DATABASE_URL" == *\?* ]] && url="$url?${DATABASE_URL#*\?}"
  echo "== $t"
  if {
    cat "$here/supabase_stubs.sql"
    for m in "$root"/supabase/migrations/*.sql; do cat "$m"; echo; done
    cat "$here/$(basename "$t")"
  } | "$PSQL" "$url" -X -q -v ON_ERROR_STOP=1 2>&1 | sed 's/^psql:[^ ]* WARNING:  /  /;s/^WARNING:  /  /'; then
    :  # pipefail: a psql error makes the whole pipeline fail
  else
    failed=1
  fi
  "$PSQL" "$DATABASE_URL" -qc "drop database if exists $db" >/dev/null
done

if [ $failed -ne 0 ]; then echo "DATABASE TESTS FAILED" >&2; exit 1; fi
echo "database tests passed"
