#!/usr/bin/env bash
# Runs once per "docker compose up" in the API image, before the API starts. Same steps as the installer, from the same library:
# create the application role and database objects, apply the migrations, refresh the application rights, load the session context key,
# record the deployment, and create the first System Admin when none exists.
# Needs: PGHOST PGUSER PGPASSWORD (the database superuser), DB_NAME, DB_APP_PASSWORD, SHAM_CONTEXT_KEY. For the first start also ADMIN_NAME,
# ADMIN_EMAIL and ADMIN_PASSWORD (read from the shell that runs "docker compose up"; they are never written to a file).
set -euo pipefail
export PGOPTIONS="-c client_min_messages=warning"
psql_su() { psql -v ON_ERROR_STOP=1 -qAt "$@"; }
MIGRATIONS_DIR=/opt/sham/api/prisma/migrations
LEGACY_LAST=0009_identity_writes
DB_NAME=${DB_NAME:-sham}
. /opt/sham/tools/install/lib-migrate.sh
die() { echo "xx $*" >&2; exit 1; }
[[ ${SHAM_CONTEXT_KEY:-} =~ ^[0-9a-fA-F]{64}$ ]] || die "SHAM_CONTEXT_KEY must be 64 hex characters (run infra/docker/setup.sh)."
[[ -n ${DB_APP_PASSWORD:-} ]] || die "DB_APP_PASSWORD is empty (run infra/docker/setup.sh)."

for i in $(seq 1 30); do psql_su -d postgres -c "SELECT 1" >/dev/null 2>&1 && break; sleep 1; done
psql_su -d postgres -c "SELECT 1" >/dev/null || die "The database does not answer."

# ARC-07: the login role is sham_app (8853 renames pmis_app -> sham_app and
# leaves pmis_app NOLOGIN with no table rights). Never give pmis_app LOGIN:
# if sham_app exists set its password, else if pmis_app exists rename it,
# else create sham_app LOGIN (the installer block).
if [[ $(psql_su -d postgres -c "SELECT 1 FROM pg_roles WHERE rolname = 'sham_app'") == 1 ]]; then
  printf 'ALTER ROLE sham_app WITH LOGIN PASSWORD %s;\n' "$(sql_lit "$DB_APP_PASSWORD")" | psql_su -d postgres >/dev/null
elif [[ $(psql_su -d postgres -c "SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app'") == 1 ]]; then
  printf 'ALTER ROLE pmis_app RENAME TO sham_app;\nALTER ROLE sham_app WITH LOGIN PASSWORD %s;\n' "$(sql_lit "$DB_APP_PASSWORD")" | psql_su -d postgres >/dev/null
  echo "Role pmis_app renamed to sham_app."
else
  printf 'CREATE ROLE sham_app LOGIN PASSWORD %s;\n' "$(sql_lit "$DB_APP_PASSWORD")" | psql_su -d postgres >/dev/null
  echo "Role sham_app created."
fi
# Early migrations grant to pmis_app; keep it as a NOLOGIN alias on every
# start (including after the rename above), exactly as the Ubuntu installer.
if [[ $(psql_su -d postgres -c "SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app'") != 1 ]]; then
  psql_su -d postgres -c "CREATE ROLE pmis_app NOLOGIN" >/dev/null
  echo "Role pmis_app NOLOGIN alias created."
fi
# The Settings restore drill (migration 12422) creates and drops a scratch database, which needs
# CREATEDB: grant it to the application role (it still cannot drop the live database, which it
# does not own, and gains no right on live data). Idempotent on every start.
printf 'ALTER ROLE pmis_app CREATEDB;\n' | psql_su -d postgres >/dev/null
[[ $(psql_su -d postgres -c "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'") == 1 ]] || { createdb "$DB_NAME"; echo "Database $DB_NAME created."; }

echo "Applying migrations"
sham_apply_migrations
psql_su -d "$DB_NAME" < /opt/sham/db/sql/app_grants.sql >/dev/null
echo "   Application role rights refreshed."
printf 'SELECT app_ctx_key_install(%s);\n' "$(sql_lit "$SHAM_CONTEXT_KEY")" | psql_su -d "$DB_NAME" >/dev/null
echo "   Session context key loaded."
if [[ $(psql_su -d "$DB_NAME" -c "SELECT 1 FROM pg_proc WHERE proname = 'log_deployment'") == 1 ]]; then
  VERSION=$(sed -n 's/^  version: *//p' /opt/sham/contracts/openapi.yaml | head -1)
  NAMES="{$(IFS=,; echo "${APPLIED_NAMES[*]:-}")}"
  printf 'SELECT log_deployment(%s, NULL::text, %s::text[], %s, %s);\n' "$(sql_lit "${VERSION:-unknown}")" "$(sql_lit "$NAMES")" "$(sql_lit docker)" "$(sql_lit "$(hostname)")" \
    | psql_su -d "$DB_NAME" >/dev/null && echo "   Deployment recorded (version ${VERSION:-unknown})."
fi

ADMINS=$(psql_su -d "$DB_NAME" -c "SELECT count(*) FROM group_members gm JOIN groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active")
if (( ADMINS > 0 )); then
  echo "A System Admin already exists ($ADMINS)."
else
  # TEST2-50 (A14): compose passes these as optional so later starts need no admin values, but
  # while no System Admin exists an empty value refuses completion here (the api service only
  # starts after this step succeeds), and hash-password below refuses a weak password.
  [[ -n ${ADMIN_NAME:-} && -n ${ADMIN_EMAIL:-} && -n ${ADMIN_PASSWORD:-} ]] || die "No System Admin exists yet. Set ADMIN_NAME, ADMIN_EMAIL and ADMIN_PASSWORD in the shell and run docker compose up again."
  [[ $ADMIN_EMAIL == *@*.* ]] || die "ADMIN_EMAIL does not look like an email address."
  echo "Creating the first System Admin"
  ADMIN_HASH=$(printf '%s' "$ADMIN_PASSWORD" | SHAM_EMAIL="$ADMIN_EMAIL" node /opt/sham/api/dist/cli.js hash-password) || die "The password was refused (see the message above)."
  unset ADMIN_PASSWORD
  printf 'SELECT idm_bootstrap_admin(%s, %s, NULL::text, NULL::text, %s);\n' "$(sql_lit "$ADMIN_EMAIL")" "$(sql_lit "$ADMIN_NAME")" "$(sql_lit "$ADMIN_HASH")" | psql_su -d "$DB_NAME" >/dev/null
  echo "Created. Two-factor is off for this account until a second System Admin turns it on."
fi
echo "Database ready."
