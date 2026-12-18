#!/bin/bash
# Builds the scratch database like apps/api/test/global-setup.ts: every prisma migration in order (one transaction per file, except a marked no-transaction concurrent-index migration, which runs statement by statement outside a transaction), app_grants.sql, the 7 regions.
# Usage: builddb.sh [dbname]   Needs PG_HOST/PG_PORT/PG_SUPER (default 127.0.0.1 / 5433 / postgres, trust auth). About 30 s.
set -e
SHAM=${SHAM:-$(cd "$(dirname "$0")/../.." && pwd)}; DB=${1:-pmis_walk}
P="psql -h ${PG_HOST:-127.0.0.1} -p ${PG_PORT:-5433} -U ${PG_SUPER:-postgres} -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB"

$P -d postgres -tc "select 1 from pg_roles where rolname='sham_app'" | grep -q 1 || $P -d postgres -c "CREATE ROLE sham_app LOGIN PASSWORD 'walk-pass'"
$P -d postgres -c "ALTER ROLE sham_app PASSWORD 'walk-pass'"
for migration in "$SHAM/apps/api/prisma/migrations"/[0-9]*; do
  [ -d "$migration" ] || continue
  d=$(basename "$migration")
  # A marked no-transaction migration (SKILLS-FIX-20261218-03) must not run in a
  # transaction: CREATE INDEX CONCURRENTLY refuses one. psql autocommits each
  # statement without -1; the scratch database is rebuilt from empty, so there is
  # no invalid leftover to drop first (the installer handles that on a live server).
  if awk 'NF { print; exit }' "$SHAM/apps/api/prisma/migrations/$d/migration.sql" | grep -q '^-- sham:no-transaction'; then TXN=''; else TXN='-1'; fi
  # shellcheck disable=SC2086 # TXN is either empty or the single flag -1
  $P -d "$DB" $TXN -f "$SHAM/apps/api/prisma/migrations/$d/migration.sql" >/dev/null 2>/tmp/walk-err.txt || { echo "FAILED $d"; cat /tmp/walk-err.txt; exit 1; }

# Migration 0048 grants to pmis_app, so the pmis_app NOLOGIN role must
# exist before any migration runs.
$P -d postgres -tc "select 1 from pg_roles where rolname='pmis_app'" | grep -q 1 || $P -d postgres -c "CREATE ROLE pmis_app NOLOGIN"
done
$P -d "$DB" -f "$SHAM/db/sql/app_grants.sql" >/dev/null
$P -d "$DB" -c "INSERT INTO regions (id, code, name_en) VALUES (1,'TRIPOLI','Tripoli'),(2,'MIDDLE','Middle'),(3,'WM','WM'),(4,'ZAWIA','Zawia'),(5,'BENGHAZI','Benghazi'),(6,'GM','GM'),(7,'SEBHA','Sebha') ON CONFLICT (id) DO NOTHING"
echo BUILD_DONE
