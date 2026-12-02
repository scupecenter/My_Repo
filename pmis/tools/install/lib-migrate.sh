#!/usr/bin/env bash
# GSDN Workspace: apply the database migrations. One place for the Ubuntu installer and the Docker migrate step.
#   . lib-migrate.sh; pmis_apply_migrations
# The caller defines: psql_su (superuser psql, quiet, one value per line, stops on error), DB_NAME, MIGRATIONS_DIR and LEGACY_LAST.
# Sets APPLIED (count) and APPLIED_NAMES (array). Prints one line per migration applied.
# sql_lit 'text' prints the text as a SQL string literal.
sql_lit() { local v=${1//\'/\'\'}; printf "'%s'" "$v"; }

pmis_apply_migrations() {
  # Applied migrations are recorded in pmis_admin.migrations (outside the public schema, so the app role cannot see it).
  psql_su -d "$DB_NAME" -c "CREATE SCHEMA IF NOT EXISTS pmis_admin" \
    -c "CREATE TABLE IF NOT EXISTS pmis_admin.migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
  RECORDED=$(psql_su -d "$DB_NAME" -c "SELECT count(*) FROM pmis_admin.migrations")
  HAS_USERS=$(psql_su -d "$DB_NAME" -c "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users'")
  if (( RECORDED == 0 && HAS_USERS == 1 )); then
    echo "   Adopting the existing database: migrations up to $LEGACY_LAST were applied by the first installer."
    for d in "$MIGRATIONS_DIR"/[0-9]*/; do
      n=$(basename "$d"); [[ $n > $LEGACY_LAST ]] && break
      psql_su -d "$DB_NAME" -c "INSERT INTO pmis_admin.migrations (name) VALUES ('$n') ON CONFLICT DO NOTHING"
    done
  fi
  APPLIED=0
  APPLIED_NAMES=()
  for d in "$MIGRATIONS_DIR"/[0-9]*/; do
    n=$(basename "$d")
    [[ $(psql_su -d "$DB_NAME" -c "SELECT 1 FROM pmis_admin.migrations WHERE name = '$n'") == 1 ]] && continue
    echo "   $n"
    # Each migration and its record commit together, or neither does.
    { echo "BEGIN;"; cat "$d/migration.sql"; echo; echo "INSERT INTO pmis_admin.migrations (name) VALUES ('$n');"; echo "COMMIT;"; } \
      | psql_su -d "$DB_NAME" >/dev/null
    APPLIED=$((APPLIED + 1))
    APPLIED_NAMES+=("$n")
  done
  (( APPLIED )) || echo "   Nothing new."
}
