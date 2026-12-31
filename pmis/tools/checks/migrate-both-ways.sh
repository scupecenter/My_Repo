#!/usr/bin/env bash
# ARC-05 migrate-both-ways: fresh install and upgrade must end in the same schema.
#
#   (a) fresh:   empty database + every current migration in the official
#                ARC-05 two-phase order (lib-migrate.sh / CI fresh gate:
#                legacy byte order, then timestamp folders), then grants.
#   (b) upgrade: empty database + every PREVIOUS-release migration, then only
#                the current migrations the previous release did not have
#                (what lib-migrate.sh applies on an existing customer), then grants.
# Both paths must finish with 0 errors, an empty normalised
# `pg_dump --schema-only` diff, and equal md5 over (table, row count) for
# every public table (the catalogue/seed contents a migration leaves behind).
# Any difference fails and prints the diff. No migration is added or changed
# by this script; it only applies the folders it is pointed at.
#
# Required: PGHOST/PGPORT/PGUSER/PGPASSWORD for a throwaway PostgreSQL 16
# with pgvector available, and PREVIOUS_MIGRATIONS_DIR (the previous
# release's prisma/migrations folder). Optional: MIGRATIONS_DIR,
# GRANTS_SQL, FRESH_DB, UPGRADE_DB.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
MIGRATIONS_DIR=${MIGRATIONS_DIR:-$ROOT/pmis/apps/api/prisma/migrations}
GRANTS_SQL=${GRANTS_SQL:-$ROOT/pmis/db/sql/app_grants.sql}
FRESH_DB=${FRESH_DB:-mig_both_fresh}
UPGRADE_DB=${UPGRADE_DB:-mig_both_upgrade}
[[ -n ${PREVIOUS_MIGRATIONS_DIR:-} && -d $PREVIOUS_MIGRATIONS_DIR ]] || {
  echo "PREVIOUS_MIGRATIONS_DIR must name the previous release migrations folder" >&2; exit 2; }
[[ -d $MIGRATIONS_DIR ]] || { echo "no migrations at $MIGRATIONS_DIR" >&2; exit 2; }
for db in "$FRESH_DB" "$UPGRADE_DB"; do
  [[ $db =~ ^[A-Za-z0-9_]+$ ]] || { echo "unsafe database name: $db" >&2; exit 2; }
done

psql_admin() { psql -v ON_ERROR_STOP=1 -qAt -d postgres "$@"; }
apply_dir() { # db dir [skip-list-file]
  local db=$1 dir=$2 skip=${3:-} d name
  # ARC-05 two-phase order, the same as lib-migrate.sh and the CI fresh
  # gate: legacy folders in LC_ALL=C byte order first, then the
  # YYYYMMDDHHMM timestamp folders chronologically. Plain lexicographic
  # order would run a timestamp migration (e.g. the catalogue fill)
  # before the legacy 9999999x tail that creates its tables, which is
  # not the order any install path applies.
  while IFS= read -r name; do
    [[ -f $dir/$name/migration.sql ]] || continue
    if [[ -n $skip ]] && grep -qx "$name" "$skip"; then continue; fi
    psql -v ON_ERROR_STOP=1 -q -1 -d "$db" -f "$dir/$name/migration.sql" >/dev/null \
      || { echo "::error::migration $name failed on $db" >&2; return 1; }
  done < <(
    ls "$dir" | grep -E '^[0-9]' | grep -vE '^[0-9]{12}_' | grep -v '^000000_baseline$' | LC_ALL=C sort
    ls "$dir" | grep -E '^[0-9]{12}_' | LC_ALL=C sort || true
  )
}
apply_grants() {
  [[ -f $GRANTS_SQL ]] || return 0
  psql -v ON_ERROR_STOP=1 -q -1 -d "$1" -f "$GRANTS_SQL" >/dev/null \
    || { echo "::error::app_grants.sql failed on $1" >&2; return 1; }
}

# Roles the migrations grant to (same prelude as the CI fresh gate).
psql_admin <<'SQL'
SELECT format('CREATE ROLE sham_app LOGIN PASSWORD %L', 'migrate-both-ways-ci')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') \gexec
SELECT 'CREATE ROLE pmis_app NOLOGIN'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') \gexec
SQL
for db in "$FRESH_DB" "$UPGRADE_DB"; do
  psql_admin -c "DROP DATABASE IF EXISTS $db WITH (FORCE)" -c "CREATE DATABASE $db"
done

echo "fresh: all current migrations on $FRESH_DB"
apply_dir "$FRESH_DB" "$MIGRATIONS_DIR"
apply_grants "$FRESH_DB"

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
ls "$PREVIOUS_MIGRATIONS_DIR" | grep -E '^[0-9]' | LC_ALL=C sort > "$TMP/previous.txt"
echo "upgrade: $(wc -l < "$TMP/previous.txt") previous migrations, then the new ones, on $UPGRADE_DB"
apply_dir "$UPGRADE_DB" "$PREVIOUS_MIGRATIONS_DIR"
apply_dir "$UPGRADE_DB" "$MIGRATIONS_DIR" "$TMP/previous.txt"
apply_grants "$UPGRADE_DB"

normalise() { # db -> normalised schema-only dump on stdout
  pg_dump --schema-only --no-owner --no-privileges -d "$1" \
    | grep -vE '^--|^\\(un)?restrict|^SET |^SELECT pg_catalog\.set_config|^$' \
    | LC_ALL=C sort
}
normalise "$FRESH_DB" > "$TMP/fresh.schema"
normalise "$UPGRADE_DB" > "$TMP/upgrade.schema"
catalogue_md5() {
  psql -v ON_ERROR_STOP=1 -qAt -d "$1" <<'SQL' | md5sum | cut -d' ' -f1
SELECT format('SELECT %L, count(*) FROM public.%I;', tablename, tablename)
FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename \gexec
SQL
}
fresh_md5=$(catalogue_md5 "$FRESH_DB")
upgrade_md5=$(catalogue_md5 "$UPGRADE_DB")
echo "catalogue md5: fresh=$fresh_md5 upgrade=$upgrade_md5"
fail=0
if ! diff -u "$TMP/fresh.schema" "$TMP/upgrade.schema" > "$TMP/schema.diff"; then
  echo "::error::schema diff between fresh and upgrade (first 200 lines):" >&2
  head -200 "$TMP/schema.diff" >&2
  fail=1
fi
[[ $fresh_md5 == "$upgrade_md5" ]] || { echo "::error::catalogue md5 differs" >&2; fail=1; }
[[ $fail -eq 0 ]] && echo "migrate-both-ways: ok (0 errors, empty schema diff, catalogue md5 equal)"
exit "$fail"
