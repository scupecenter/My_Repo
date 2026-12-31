#!/usr/bin/env bash
# PMO/PMIS: apply the database migrations. One place for the Ubuntu installer and the Docker migrate step.
#   . lib-migrate.sh; sham_apply_migrations
# The caller defines: psql_su (superuser psql, quiet, one value per line, stops on error), DB_NAME, MIGRATIONS_DIR and LEGACY_LAST, and has
# sourced (or lets this file source) migration-checksums.sh. Sets APPLIED (count) and APPLIED_NAMES (array). Prints one line per migration applied.
# sql_lit 'text' prints the text as a SQL string literal.
_LIB_MIGRATE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
declare -F sql_lit >/dev/null || sql_lit() { local v=${1//\'/\'\'}; printf "'%s'" "$v"; }
declare -F sham_ensure_table >/dev/null || . "$_LIB_MIGRATE_DIR/migration-checksums.sh"

# sham_compat_before NAME / sham_compat_after NAME: SQL run in the transaction of one shipped migration, right before and right
# after its file. Shipped files are never edited (their checksum is recorded on every installed system), so a file that no longer
# runs on an EMPTY database is helped here. An installed system has the migration recorded and never reaches these lines.
#   9649_pmo_reports: pmo_dictionary_sync_from_setting() ends owned by sham_definer and is called in the same file, but the file
#   grants pmo_dictionary_items() to pmis_definer only. Since the role sweep below gives sham_definer its table rights during the
#   run, the call no longer returns early and stops with "permission denied for function pmo_dictionary_items". Functions created
#   by this one file are executable by sham_definer from the start; the sweep makes it their owner anyway.
sham_compat_before() {
  case $1 in
    9649_pmo_reports) echo "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO sham_definer;" ;;
  esac
}
sham_compat_after() {
  case $1 in
    9649_pmo_reports) echo "ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM sham_definer;" ;;
  esac
}

sham_apply_migrations() {
  # Official migration order is lexicographic (byte order), decided 2026-12-14: pin collation so the folder glob
  # sorts exactly like CI's LC_ALL=C sort and the API test setup, on any server locale.
  export LC_COLLATE=C
  # Applied migrations are recorded in <tracking schema>.migrations (outside the public schema, so the app role cannot see it).
  # The tracking schema is sham_admin when it exists, else pmis_admin.
  # It is looked up again for every migration, because the schema in use may differ after a migration runs. A schema is only created when neither exists.
  track_schema() {
    if [[ $(psql_su -d "$DB_NAME" -c "SELECT to_regclass('sham_admin.migrations') IS NOT NULL") == t ]]; then echo sham_admin; else echo pmis_admin; fi
  }
  if [[ $(psql_su -d "$DB_NAME" -c "SELECT to_regnamespace('sham_admin') IS NULL AND to_regnamespace('pmis_admin') IS NULL") == t ]]; then
    psql_su -d "$DB_NAME" -c "CREATE SCHEMA pmis_admin"
  fi
  TRACK=$(psql_su -d "$DB_NAME" -c "SELECT CASE WHEN to_regnamespace('sham_admin') IS NOT NULL THEN 'sham_admin' ELSE 'pmis_admin' END")
  psql_su -d "$DB_NAME" -c "CREATE TABLE IF NOT EXISTS $TRACK.migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
  sham_ensure_table
  RECORDED=$(psql_su -d "$DB_NAME" -c "SELECT count(*) FROM $(track_schema).migrations")
  HAS_USERS=$(psql_su -d "$DB_NAME" -c "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users'")
  if (( RECORDED == 0 && HAS_USERS == 1 )); then
    echo "   Adopting the existing database: migrations up to $LEGACY_LAST were applied by the first installer."
    for d in "$MIGRATIONS_DIR"/[0-9]*/; do
      n=$(basename "$d"); [[ $n > $LEGACY_LAST ]] && break
      psql_su -d "$DB_NAME" -c "INSERT INTO $(track_schema).migrations (name) VALUES ('$n') ON CONFLICT DO NOTHING"
    done
  fi
  SHAM_BACKFILL=1 sham_verify
  # pgvector preflight (migration 9735): stop before applying anything when the semantic-index migration is
  # present but the extension is not available on this server, naming the remedy.
  if [[ -d "$MIGRATIONS_DIR/9735_ai_semantic_index" ]] \
     && [[ $(psql_su -d "$DB_NAME" -c "SELECT 1 FROM pg_available_extensions WHERE name = 'vector'") != 1 ]]; then
    _pgv_msg="Migration 9735_ai_semantic_index requires the pgvector extension, which is not available on this PostgreSQL server. Install it first (Debian/Ubuntu: postgresql-16-pgvector; Docker: pgvector/pgvector:pg16), then re-run. No migration was applied in this run."
    if declare -F die >/dev/null; then die "$_pgv_msg"; else echo "xx $_pgv_msg" >&2; return 1; fi
  fi
  APPLIED=0
  APPLIED_NAMES=()
  # ARC-05: order is two-phase. Legacy folders (everything that is not a
  # YYYYMMDDHHMM_name timestamp and not the baseline) keep the official lexicographic
  # order decided 2026-12-14; timestamp folders then run in lexicographic order among
  # themselves, which is chronological. A timestamp name alone would sort before the
  # legacy 9xxx folders in byte order and run against a schema that does not exist yet
  # on a fresh install while running last on an upgrade: the two paths must end equal.
  apply_dir() {
    local d=$1 n sum
    n=$(basename "$d")
    [[ $(psql_su -d "$DB_NAME" -c "SELECT 1 FROM $(track_schema).migrations WHERE name = '$n'") == 1 ]] && return 0
    echo "   $n"
    # Each migration, its name record and its checksum commit together, or none of them does. Both go to whichever tracking schema exists after the
    # migration ran, so the inserts are built at run time instead of naming a fixed schema.
    sum=$(sham_sha "$d/migration.sql")
    # ARC-04: a migration that still names a pmis_* alias role is repaired inside its own transaction,
    # before the checksum insert, so a later migration calling through a sham_* definer never stops
    # mid-upgrade. The sweep is a no-op until ren_sham_sweep() exists (9403) and runs only when the
    # migration text names an alias role (ARC-04 cheap gate: names only).
    sweep=""
    if grep -Eq "pmis_(definer|identity_owner|reset_owner|migrator)|'pmis_'[[:space:]]*\|\|" "$d/migration.sql"; then
      sweep="DO \$sweep\$ BEGIN IF to_regprocedure('public.ren_sham_sweep()') IS NOT NULL THEN PERFORM public.ren_sham_sweep(); END IF; END \$sweep\$;"
    fi
    { echo "BEGIN;"; sham_compat_before "$n"; cat "$d/migration.sql"; echo
      sham_compat_after "$n"
      if [[ -n $sweep ]]; then echo "$sweep"; fi
      echo "DO \$rec\$ DECLARE s text; BEGIN SELECT CASE WHEN to_regclass('sham_admin.migrations') IS NOT NULL THEN 'sham_admin' ELSE 'pmis_admin' END INTO s; EXECUTE format('INSERT INTO %s.migrations (name) VALUES (%L)', s, '$n'); EXECUTE format('INSERT INTO %s.sham_migration_checksums (name, sha256, source) VALUES (%L, %L, ''apply'') ON CONFLICT (name) DO NOTHING', s, '$n', '$sum'); END \$rec\$;"
      echo "COMMIT;"; } | psql_su -d "$DB_NAME" >/dev/null
    APPLIED=$((APPLIED + 1))
    APPLIED_NAMES+=("$n")
  }
  # ARC-05 baseline: 000000_baseline (schema + catalogue seed folded from the verified
  # upgraded database) loads only into an empty database; every name it folds, listed
  # one per line in its folded.txt, is recorded as applied so the legacy loop skips it.
  # No baseline folder ships yet: until the integrated database is frozen into one,
  # this branch is inert and a fresh install replays the legacy folders as before.
  if [[ -d "$MIGRATIONS_DIR/000000_baseline" && $RECORDED == 0 && $HAS_USERS == 0 ]]; then
    apply_dir "$MIGRATIONS_DIR/000000_baseline"
    if [[ -f "$MIGRATIONS_DIR/000000_baseline/folded.txt" ]]; then
      while IFS= read -r folded; do
        [[ -n $folded ]] || continue
        psql_su -d "$DB_NAME" -c "INSERT INTO $(track_schema).migrations (name) VALUES ('$folded') ON CONFLICT DO NOTHING"
      done < "$MIGRATIONS_DIR/000000_baseline/folded.txt"
    fi
  fi
  for d in "$MIGRATIONS_DIR"/[0-9]*/; do
    n=$(basename "$d")
    [[ $n =~ ^[0-9]{12}_ ]] && continue
    [[ $n == 000000_baseline ]] && continue
    apply_dir "$d"
  done
  for d in "$MIGRATIONS_DIR"/[0-9]*/; do
    n=$(basename "$d")
    [[ $n =~ ^[0-9]{12}_ ]] || continue
    apply_dir "$d"
  done
  (( APPLIED )) || echo "   Nothing new."
}
