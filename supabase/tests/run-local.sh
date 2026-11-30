#!/usr/bin/env bash
# Applies all migrations to a throwaway LOCAL PostgreSQL and runs the SQL tests.
# Never point this at a Supabase project. Needs: psql + a local server.
# Usage: PGHOST=/tmp PGPORT=54329 PGUSER=postgres bash supabase/tests/run-local.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
case "${PGHOST:-}" in
  *supabase.co*|*supabase.com*) echo "Refusing to run against a Supabase host" >&2; exit 1 ;;
esac
DB="${TEST_DB:-bhn_test}"
psql -q -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
psql -q -d "$DB" -v ON_ERROR_STOP=1 -f supabase/tests/00_supabase_stub.sql
for f in supabase/migrations/*.sql; do
  psql -q -d "$DB" -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1 || { echo "Migration failed: $f" >&2; psql -q -d "$DB" -v ON_ERROR_STOP=1 -f "$f"; exit 1; }
done
for h in supabase/tests/0[1-9]_*.sql; do
  psql -q -d "$DB" -v ON_ERROR_STOP=1 -f "$h" >/dev/null
done
# Second-session connection string for concurrency tests (dblink).
CONN="host=${PGHOST:-localhost} port=${PGPORT:-5432} user=${PGUSER:-postgres} dbname=$DB"
[ -n "${PGPASSWORD:-}" ] && CONN="$CONN password=$PGPASSWORD"
for t in supabase/tests/[1-9]*.test.sql; do
  echo "== $t"
  psql -q -d "$DB" -v ON_ERROR_STOP=1 -v "peer_conn=$CONN" -tA -f "$t"
done
