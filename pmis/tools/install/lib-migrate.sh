#!/usr/bin/env bash
# PMO/PMIS: apply the database migrations. One place for the Ubuntu installer and the Docker migrate step.
#   . lib-migrate.sh; sham_apply_migrations
# The caller defines: psql_su (superuser psql, quiet, one value per line, stops on error), DB_NAME, MIGRATIONS_DIR and LEGACY_LAST, and has
# sourced (or lets this file source) migration-checksums.sh. Sets APPLIED (count) and APPLIED_NAMES (array). Prints one line per migration applied.
# sql_lit 'text' prints the text as a SQL string literal.
_LIB_MIGRATE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
declare -F sql_lit >/dev/null || sql_lit() { local v=${1//\'/\'\'}; printf "'%s'" "$v"; }
declare -F sham_ensure_table >/dev/null || . "$_LIB_MIGRATE_DIR/migration-checksums.sh"

# BEGIN concurrent-migration (tools/install/test-migration-lock.sh extracts this block; keep the markers)
# CREATE INDEX CONCURRENTLY cannot run inside the migration transaction below, and a failed
# concurrent build leaves an INVALID index behind. A migration whose first line is
# "-- sham:no-transaction" opts into this path and may contain ONLY
# CREATE [UNIQUE] INDEX CONCURRENTLY IF NOT EXISTS <name> ON ... statements (the
# check-concurrent-index-migrations gate enforces the same rule in CI; it is re-checked here
# before anything runs, so a hand-copied tree cannot smuggle other DDL past it). The builds run
# in one psql session under the session advisory lock (the same key the transactional path
# takes per transaction, so the two paths still serialise against each other and against an
# installer on another host) with the same bounded lock wait. A same-named INVALID index left
# by a crashed build is dropped concurrently first, every named index is verified valid after
# the builds, and only then is the migration recorded: a crash anywhere before the record is
# healed by re-running, which skips the valid builds and rebuilds the invalid one.
apply_concurrent_migration() {
  local file=$1 name=$2 sum=$3
  local statements names stmt in_list values_list
  statements=$(sed -e 's:/\*[^*]*\*/: :g' -e 's:--.*$::' "$file" | tr '\n' ' ' | tr ';' '\n' \
    | sed -e 's:^[[:space:]]*::' -e 's:[[:space:]]*$::' | grep -v '^$' || true)
  [[ -n $statements ]] || die "Migration $name is marked no-transaction but contains no statement. Nothing was applied."
  names=""
  while IFS= read -r stmt; do
    if [[ $stmt =~ ^[Cc][Rr][Ee][Aa][Tt][Ee][[:space:]]+([Uu][Nn][Ii][Qq][Uu][Ee][[:space:]]+)?[Ii][Nn][Dd][Ee][Xx][[:space:]]+[Cc][Oo][Nn][Cc][Uu][Rr][Rr][Ee][Nn][Tt][Ll][Yy][[:space:]]+[Ii][Ff][[:space:]]+[Nn][Oo][Tt][[:space:]]+[Ee][Xx][Ii][Ss][Tt][Ss][[:space:]]+([a-z_][a-z0-9_$]*)[[:space:]]+[Oo][Nn][[:space:]] ]]; then
      names="$names ${BASH_REMATCH[2]}"
    else
      die "Migration $name is marked no-transaction but contains a statement that is not CREATE [UNIQUE] INDEX CONCURRENTLY IF NOT EXISTS <name> ON ...: $stmt. Nothing was applied."
    fi
  done <<< "$statements"
  in_list=$(printf "'%s'," $names); in_list=${in_list%,}
  values_list=$(printf "('%s')," $names); values_list=${values_list%,}
  {
    echo "SELECT pg_advisory_lock(727001, 1);"
    echo "SET lock_timeout = '60s';"
    echo "SELECT format('DROP INDEX CONCURRENTLY IF EXISTS %I.%I', n.nspname, c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_index i ON i.indexrelid = c.oid WHERE n.nspname = 'public' AND c.relname IN ($in_list) AND NOT i.indisvalid \\gexec"
    cat "$file"; echo
    echo "DO \$verify\$ BEGIN IF EXISTS (SELECT 1 FROM (VALUES $values_list) AS v(name) LEFT JOIN pg_class c ON c.relname = v.name AND c.relnamespace = 'public'::regnamespace LEFT JOIN pg_index i ON i.indexrelid = c.oid WHERE i.indisvalid IS DISTINCT FROM true) THEN RAISE EXCEPTION 'concurrent index build did not leave every named index valid'; END IF; END \$verify\$;"
    echo "DO \$rec\$ DECLARE s text; BEGIN SELECT CASE WHEN to_regclass('sham_admin.migrations') IS NOT NULL THEN 'sham_admin' ELSE 'pmis_admin' END INTO s; EXECUTE format('INSERT INTO %s.migrations (name) VALUES (%L)', s, '$name'); EXECUTE format('INSERT INTO %s.sham_migration_checksums (name, sha256, source) VALUES (%L, %L, ''apply'') ON CONFLICT (name) DO NOTHING', s, '$name', '$sum'); END \$rec\$;"
    echo "SELECT pg_advisory_unlock(727001, 1);"
  } | psql_su -d "$DB_NAME" >/dev/null
}
# END concurrent-migration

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
  for d in "$MIGRATIONS_DIR"/[0-9]*/; do
    n=$(basename "$d")
    [[ $(psql_su -d "$DB_NAME" -c "SELECT 1 FROM $(track_schema).migrations WHERE name = '$n'") == 1 ]] && continue
    echo "   $n"
    # Each migration, its name record and its checksum commit together, or none of them does. Both go to whichever tracking schema exists after the
    # migration ran, so the inserts are built at run time instead of naming a fixed schema.
    sum=$(sham_sha "$d/migration.sql")
    # A marked no-transaction migration builds its indexes CONCURRENTLY outside a transaction
    # (see apply_concurrent_migration above); everything else keeps the transactional path.
    if awk 'NF { print; exit }' "$d/migration.sql" | grep -q '^-- sham:no-transaction'; then
      apply_concurrent_migration "$d/migration.sql" "$n" "$sum"
      APPLIED=$((APPLIED + 1))
      APPLIED_NAMES+=("$n")
      continue
    fi
    # Bounded lock wait + one migration at a time in the database itself: a plain CREATE INDEX
    # (CONCURRENTLY cannot run inside this transaction) waits for a share lock while writes queue
    # behind it, so the wait is capped at 60 s (longer than any request transaction) and the
    # migration fails for a re-run instead of blocking writes without limit. The advisory lock
    # serialises migrations even against an installer on another host; a migration may still set
    # its own lock_timeout, which then wins. No statement_timeout: building an index on a large
    # table legitimately takes longer than any safe cap.
    { echo "BEGIN; SET LOCAL lock_timeout = '60s'; SELECT pg_advisory_xact_lock(727001, 1);"; cat "$d/migration.sql"; echo
      echo "DO \$rec\$ DECLARE s text; BEGIN SELECT CASE WHEN to_regclass('sham_admin.migrations') IS NOT NULL THEN 'sham_admin' ELSE 'pmis_admin' END INTO s; EXECUTE format('INSERT INTO %s.migrations (name) VALUES (%L)', s, '$n'); EXECUTE format('INSERT INTO %s.sham_migration_checksums (name, sha256, source) VALUES (%L, %L, ''apply'') ON CONFLICT (name) DO NOTHING', s, '$n', '$sum'); END \$rec\$;"
      echo "COMMIT;"; } | psql_su -d "$DB_NAME" >/dev/null
    APPLIED=$((APPLIED + 1))
    APPLIED_NAMES+=("$n")
  done
  (( APPLIED )) || echo "   Nothing new."
}
