#!/usr/bin/env bash
# PMO/PMIS: shared settings and helpers for the database backup scripts (owner answer Q196). Sourced by db-backup.sh,
# Sham PMIS: shared settings and helpers for the database backup scripts (owner answer Q196). Sourced by db-backup.sh,
# db-backup-check.sh, db-dump.sh and db-restore.sh. Not run on its own. See infra/RUNBOOK.md, section 8 (database backup).
#
# Settings come from the environment, then from DB_BACKUP_ENV (default /etc/pgbackrest/db-backup.env, written by
# tools/install/install-db-backup.sh). That file holds no secret. The scripts run as the postgres user: it reads the pgBackRest
# configuration and the keys (/etc/pgbackrest: owner root, group postgres) and connects to PostgreSQL over the local socket
# (peer authentication), so no password is needed or stored.

# Installation names are derived from the one identifier registry by the installer, which records
# them in system-identifier.env next to the settings file. These scripts are installed outside the
# checkout, so they read that generated file; an installation made before it existed keeps the
# current names below. SYSTEM_IDENTIFIER_ENV overrides the location (tests).
SYSTEM_IDENTIFIER_ENV=${SYSTEM_IDENTIFIER_ENV:-/etc/sham/system-identifier.env}
if [[ -r $SYSTEM_IDENTIFIER_ENV ]]; then
  # shellcheck disable=SC1090
  . "$SYSTEM_IDENTIFIER_ENV"
fi
SYSTEM_SLUG=${SYSTEM_SLUG:-sham}
SYSTEM_ENV_PREFIX=${SYSTEM_ENV_PREFIX:-SHAM}
SYSTEM_CONF_DIR=${SYSTEM_CONF_DIR:-/etc/$SYSTEM_SLUG}
SYSTEM_STATE_DIR=${SYSTEM_STATE_DIR:-/var/lib/$SYSTEM_SLUG}
SYSTEM_LIB_DIR=${SYSTEM_LIB_DIR:-/usr/local/lib/$SYSTEM_SLUG}
SYSTEM_ENV_FILE=${SYSTEM_ENV_FILE:-$SYSTEM_CONF_DIR/$SYSTEM_SLUG.env}
SYSTEM_FILES_BACKUP_UNIT=${SYSTEM_FILES_BACKUP_UNIT:-$SYSTEM_SLUG-files-backup}
SYSTEM_DB_JOB_PREFIX=${SYSTEM_DB_JOB_PREFIX:-$SYSTEM_SLUG-db}
SYSTEM_STAGING_DIR=${SYSTEM_STAGING_DIR:-/var/tmp/$SYSTEM_SLUG-files-staging}

DB_BACKUP_ENV=${DB_BACKUP_ENV:-/etc/pgbackrest/db-backup.env}
if [[ -r $DB_BACKUP_ENV ]]; then
  set -a
  # shellcheck disable=SC1090
  . "$DB_BACKUP_ENV"
  set +a
fi

PGBACKREST_CONFIG=${PGBACKREST_CONFIG:-/etc/pgbackrest/pgbackrest.conf}
# Where the cipher keys are (conf.d/secret.conf). config-include-path is command-line only in pgBackRest, so it is passed on every call.
PGBACKREST_INCLUDE=${PGBACKREST_INCLUDE:-$(dirname "$PGBACKREST_CONFIG")/conf.d}
DB_BACKUP_STANZA=${DB_BACKUP_STANZA:-$SYSTEM_SLUG}  # an existing server keeps its stanza from db-backup.env
DB_BACKUP_REPOS=${DB_BACKUP_REPOS:-1}              # repositories that get a full backup every night
DB_BACKUP_WEEKLY_REPO=${DB_BACKUP_WEEKLY_REPO:-}   # optional: weekly full copy (8 kept)
DB_BACKUP_MONTHLY_REPO=${DB_BACKUP_MONTHLY_REPO:-} # optional: monthly full copy (12 kept)
# The database port/name variables carry the derived environment prefix (<PREFIX>_DB_PORT,
# <PREFIX>_DB_NAME). PMIS_DB_PORT and PMIS_DB_NAME are also accepted as fallback when the
# corresponding prefixed variable is not set (upgrade compatibility).
_db_port_var=${SYSTEM_ENV_PREFIX}_DB_PORT; _db_name_var=${SYSTEM_ENV_PREFIX}_DB_NAME
SHAM_DB_PORT=${!_db_port_var:-}; SHAM_DB_NAME=${!_db_name_var:-}
if [[ -z $SHAM_DB_PORT && -n ${PMIS_DB_PORT:-} ]]; then SHAM_DB_PORT=$PMIS_DB_PORT; echo "db-common: PMIS_DB_PORT is deprecated, use $_db_port_var" >&2; fi
if [[ -z $SHAM_DB_NAME && -n ${PMIS_DB_NAME:-} ]]; then SHAM_DB_NAME=$PMIS_DB_NAME; echo "db-common: PMIS_DB_NAME is deprecated, use $_db_name_var" >&2; fi
SHAM_DB_PORT=${SHAM_DB_PORT:-5432}
SHAM_DB_NAME=${SHAM_DB_NAME:-pmis}
DB_LIVE_PGDATA=${DB_LIVE_PGDATA:-/var/lib/postgresql/16/main}
DB_CHECK_STATE=${DB_CHECK_STATE:-$SYSTEM_STATE_DIR/db-backup/db-backup-check.state}
PG_BIN=${PG_BIN:-/usr/lib/postgresql/16/bin}

# psql as the current (postgres) user, to PMO/PMIS database, over the local socket.
# psql as the current (postgres) user, to Sham PMIS database, over the local socket.
db_psql() { psql -X -q -At -v ON_ERROR_STOP=1 -p "$SHAM_DB_PORT" -d "$SHAM_DB_NAME" "$@"; }

# pgBackRest for this stanza. Options go before the command.
db_pgbackrest() { pgbackrest --config="$PGBACKREST_CONFIG" --config-include-path="$PGBACKREST_INCLUDE" --stanza="$DB_BACKUP_STANZA" --log-level-console=warn "$@"; }

# db_job_start NAME: opens a job_runs row (shown in Logs > Job runs). Prints its id, or nothing when it cannot be written.
db_job_start() {
  db_psql -v name="$1" -v host="$(hostname)" 2>/dev/null <<'SQL' || true
SELECT job_run_start(:'name'::text, :'host'::text);
SQL
}

# db_job_finish ID OUTCOME ROWS ERROR DETAIL_JSON: closes the row. Never fails the caller.
db_job_finish() {
  [[ -n ${1:-} ]] || return 0
  db_psql -v id="$1" -v outcome="$2" -v rows="${3:-}" -v err="${4:-}" -v detail="${5:-}" 2>/dev/null <<'SQL' || true
SELECT job_run_finish(:'id'::uuid, :'outcome'::text, nullif(:'rows', '')::bigint, nullif(:'err', ''), nullif(:'detail', '')::jsonb);
SQL
}
