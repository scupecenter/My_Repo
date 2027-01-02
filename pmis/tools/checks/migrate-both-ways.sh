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
# Deterministic planner for both replays: historical tpl_master_columns()
# ordered Master candidates by task_code only, so tied candidates (one task
# in several streams) took the planner's join order and the Master
# field_set_hash flipped between fresh and upgrade replay, issuing 2 extra
# template versions (audit template_version_issued) in fresh only.
# Migration 202701021930 makes the order deterministic going forward; this
# pin makes the historical replay itself planner-independent. The md5
# comparison below is unchanged.
export PGOPTIONS="-c max_parallel_workers_per_gather=0 -c enable_hashjoin=off -c enable_hashagg=off -c enable_mergejoin=off"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
MIGRATIONS_DIR=${MIGRATIONS_DIR:-$ROOT/pmis/apps/api/prisma/migrations}
GRANTS_SQL=${GRANTS_SQL:-$ROOT/pmis/db/sql/app_grants.sql}
FRESH_DB=${FRESH_DB:-mig_both_fresh}
UPGRADE_DB=${UPGRADE_DB:-mig_both_upgrade}
[[ -n ${PREVIOUS_MIGRATIONS_DIR:-} && -d $PREVIOUS_MIGRATIONS_DIR ]] || {
  echo "PREVIOUS_MIGRATIONS_DIR must name the previous release migrations folder" >&2; exit 2; }
[[ -d $MIGRATIONS_DIR ]] || { echo "no migrations at $MIGRATIONS_DIR" >&2; exit 2; }
CURRENT_MIGRATIONS_DIR=$MIGRATIONS_DIR
for db in "$FRESH_DB" "$UPGRADE_DB"; do
  [[ $db =~ ^[A-Za-z0-9_]+$ ]] || { echo "unsafe database name: $db" >&2; exit 2; }
done

psql_admin() { psql -v ON_ERROR_STOP=1 -qAt -d postgres "$@"; }
# CORE-01/CORE-03: one migration engine only. Both paths run the real
# installer library (two-phase order, ARC-04 sweep, checksum verification),
# never a copied loop that can drift from production installs.
psql_su() { psql -v ON_ERROR_STOP=1 -qAt "$@"; }
LEGACY_LAST=0009_identity_writes
. "$ROOT/pmis/tools/install/lib-migrate.sh"
apply_via_lib() { # db migrations-dir
  DB_NAME=$1
  MIGRATIONS_DIR=$2
  sham_apply_migrations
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
apply_via_lib "$FRESH_DB" "$CURRENT_MIGRATIONS_DIR"
apply_grants "$FRESH_DB"

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
ls "$PREVIOUS_MIGRATIONS_DIR" | grep -E '^[0-9]' | LC_ALL=C sort > "$TMP/previous.txt" || true
[[ -s $TMP/previous.txt ]] || { echo "::error::previous migrations folder is empty or wrongly extracted: $PREVIOUS_MIGRATIONS_DIR" >&2; exit 2; }
while IFS= read -r name; do
  [[ -f $PREVIOUS_MIGRATIONS_DIR/$name/migration.sql ]] || { echo "::error::previous migration $name has no migration.sql" >&2; exit 2; }
done < "$TMP/previous.txt"
echo "upgrade: $(wc -l < "$TMP/previous.txt") previous migrations, then the new ones, on $UPGRADE_DB"
# A previous release whose shipped migration was later corrected through the
# exact checksum allowlist (9649) cannot be replayed verbatim: the corrected
# shipped file is what an upgrade carries. Overlay only exact allowlisted
# corrections from the current tree onto a copy of the previous tree.
cp -a "$PREVIOUS_MIGRATIONS_DIR" "$TMP/previous-overlay"
while IFS= read -r name; do
  cur="$CURRENT_MIGRATIONS_DIR/$name/migration.sql"
  prev="$TMP/previous-overlay/$name/migration.sql"
  [[ -f $cur && -f $prev ]] || continue
  old_sum=$(sha256sum "$prev" | cut -d' ' -f1)
  new_sum=$(sha256sum "$cur" | cut -d' ' -f1)
  [[ $old_sum == "$new_sum" ]] && continue
  if sham_known_comment_fix "$name" "$old_sum" "$new_sum"; then
    cp "$cur" "$prev"
    echo "previous overlay: allowlisted correction $name"
  fi
done < "$TMP/previous.txt"
apply_via_lib "$UPGRADE_DB" "$TMP/previous-overlay"
# Second run is the real customer upgrade: tracking skips applied names and
# checksum verification stops on any edited applied file outside the exact
# allowlist in migration-checksums.sh.
apply_via_lib "$UPGRADE_DB" "$CURRENT_MIGRATIONS_DIR"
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
prosrc_md5() {
  psql -v ON_ERROR_STOP=1 -qAt -d "$1" -c "SELECT md5(string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')=' || md5(p.prosrc), E'\n' ORDER BY p.proname, pg_get_function_identity_arguments(p.oid))) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'"
}
fresh_prosrc=$(prosrc_md5 "$FRESH_DB")
upgrade_prosrc=$(prosrc_md5 "$UPGRADE_DB")
echo "prosrc md5: fresh=$fresh_prosrc upgrade=$upgrade_prosrc"
fresh_md5=$(catalogue_md5 "$FRESH_DB")
upgrade_md5=$(catalogue_md5 "$UPGRADE_DB")
echo "catalogue md5: fresh=$fresh_md5 upgrade=$upgrade_md5"
fail=0
if ! diff -u "$TMP/fresh.schema" "$TMP/upgrade.schema" > "$TMP/schema.diff"; then
  echo "::error::schema diff between fresh and upgrade (first 200 lines):" >&2
  head -200 "$TMP/schema.diff" >&2
  fail=1
fi
if [[ $fresh_md5 != "$upgrade_md5" ]]; then
  echo "::error::catalogue md5 differs; per-table row-count diff (fresh vs upgrade):" >&2
  catalogue_counts() {
    psql -v ON_ERROR_STOP=1 -qAt -d "$1" <<'SQL'
SELECT format('SELECT %L, count(*) FROM public.%I;', tablename, tablename)
FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename \gexec
SQL
  }
  catalogue_counts "$FRESH_DB" > "$TMP/fresh.counts"
  catalogue_counts "$UPGRADE_DB" > "$TMP/upgrade.counts"
  diff -u "$TMP/fresh.counts" "$TMP/upgrade.counts" >&2 || true
  for db in "$FRESH_DB" "$UPGRADE_DB"; do
    echo "--- $db audit_log tail / template_versions tail" >&2
    psql -qAt -d "$db" -c "SELECT action, entity_type, count(*) FROM public.audit_log GROUP BY 1,2 ORDER BY 1,2" > "$TMP/$db.audit" || true
    psql -qAt -d "$db" -c "SELECT v.reason, count(*) FROM public.template_versions v GROUP BY 1 ORDER BY 1" > "$TMP/$db.tpl" || true
  done
  diff -u "$TMP/$FRESH_DB.audit" "$TMP/$UPGRADE_DB.audit" >&2 || true
  diff -u "$TMP/$FRESH_DB.tpl" "$TMP/$UPGRADE_DB.tpl" >&2 || true
  fail=1
fi
[[ $fresh_prosrc == "$upgrade_prosrc" ]] || { echo "::error::md5(prosrc) differs between fresh and upgrade" >&2; fail=1; }
[[ $fail -eq 0 ]] && echo "migrate-both-ways: ok (0 errors, empty schema diff, catalogue and prosrc md5 equal)"
exit "$fail"
