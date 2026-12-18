#!/usr/bin/env bash
# PMO/PMIS: go back to the previous release after an update (code only, or code and database).
#   sudo bash pmis/tools/install/rollback.sh              swap the API and the web app back to the previous release
#   sudo bash pmis/tools/install/rollback.sh --with-db    also restore the database from the newest pre-update dump
# The installer keeps the previous API in <API_ROOT>.old and the previous web app in <WEB_ROOT>.old, and takes a database dump before it changes
# anything (pre-update-backup.sh). Without --with-db the database keeps the migrations the update applied; only use that when the previous release
# still runs on them. With --with-db everything entered after the dump is lost: the current database is renamed, not dropped, so it can be put back.
# Rolling back twice returns to the newer release. Settings ($SYSTEM_ENV_FILE_NAME, certificates, document store) are not touched.
set -euo pipefail
_install_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; . "$_install_dir/lib-system-identifier.sh"  # installation names derived from the one identifier registry
API_ROOT=${API_ROOT:-$SYSTEM_OPT_DIR/api}
WEB_ROOT=${WEB_ROOT:-$SYSTEM_WEB_DIR}
CONF=${CONF:-$SYSTEM_ENV_FILE}
BACKUP_DIR=${BACKUP_DIR:-$SYSTEM_BACKUP_DIR/pre-update}
SYSTEMCTL=${SYSTEMCTL:-systemctl}
WITH_DB=0; [[ ${1-} == --with-db ]] && WITH_DB=1
if [[ -n ${1-} && $WITH_DB -eq 0 ]]; then echo "usage: rollback.sh [--with-db]" >&2; exit 2; fi
[[ ${ROLLBACK_TEST:-0} == 1 || $EUID -eq 0 ]] || { echo "Run as root: sudo bash $0" >&2; exit 1; }
[[ -d $API_ROOT.old ]] || { echo "There is no previous API release ($API_ROOT.old). Nothing to roll back to." >&2; exit 1; }
swap() { local d=$1; [[ -d $d.old ]] || return 0; mv "$d" "$d.swap" && mv "$d.old" "$d" && mv "$d.swap" "$d.old"; }

DB_NAME=''; DB_PORT=''; DUMP=''
if (( WITH_DB )); then
  [[ -r $CONF ]] || { echo "No $CONF: cannot tell which database to restore." >&2; exit 1; }
  # $SYSTEM_ENV_FILE_NAME holds DATABASE_URL=postgresql://user:pw@host:port/name; read only the port and the name, never source the file or print the URL
  read -r DB_PORT DB_NAME < <(python3 -c 'import sys, urllib.parse as u; p = u.urlsplit(sys.stdin.read().strip()); print(p.port or 5432, p.path.lstrip("/"))' <<<"$(sed -n 's/^DATABASE_URL=//p' "$CONF" | tail -1)") || true
  [[ $DB_NAME =~ ^[A-Za-z0-9_]+$ && $DB_PORT =~ ^[0-9]+$ ]] || { echo "DATABASE_URL in $CONF has no usable database name and port." >&2; exit 1; }
  # shellcheck disable=SC2012
  DUMP=$(ls -1t "$BACKUP_DIR/$DB_NAME"-*.dump 2>/dev/null | head -1 || true)
  [[ -n $DUMP ]] || { echo "No pre-update dump for $DB_NAME in $BACKUP_DIR." >&2; exit 1; }
  sudo -u postgres pg_restore -l "$DUMP" >/dev/null || { echo "The dump $DUMP cannot be read." >&2; exit 1; }
fi

echo "==> Stopping the API"
$SYSTEMCTL stop "$SYSTEM_API_UNIT"
if (( WITH_DB )); then
  KEEP_NAME="${DB_NAME}_before_rollback_$(date -u +%Y%m%d%H%M%S)"
  echo "==> Restoring $DB_NAME from $DUMP (the current database is kept as $KEEP_NAME)"
  psql_pg() { sudo -u postgres psql -p "$DB_PORT" -v ON_ERROR_STOP=1 -qAt -d postgres "$@"; }
  psql_pg -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$DB_NAME' AND pid <> pg_backend_pid()" >/dev/null
  psql_pg -c "ALTER DATABASE \"$DB_NAME\" RENAME TO \"$KEEP_NAME\""
  if ! { sudo -u postgres createdb -p "$DB_PORT" "$DB_NAME" && sudo -u postgres pg_restore -p "$DB_PORT" -d "$DB_NAME" --exit-on-error "$DUMP"; }; then
    echo "The restore failed. Putting the current database back." >&2
    psql_pg -c "DROP DATABASE IF EXISTS \"$DB_NAME\"" || true
    psql_pg -c "ALTER DATABASE \"$KEEP_NAME\" RENAME TO \"$DB_NAME\""
    $SYSTEMCTL start "$SYSTEM_API_UNIT" || true
    exit 1
  fi
fi
echo "==> Swapping back to the previous release"
swap "$API_ROOT"
swap "$WEB_ROOT"
echo "==> Starting the API"
$SYSTEMCTL start "$SYSTEM_API_UNIT"
$SYSTEMCTL reload nginx 2>/dev/null || true
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
if [[ -x $HERE/health-gate.sh ]]; then bash "$HERE/health-gate.sh" || echo "WARNING: the health check failed after the rollback." >&2; fi
echo "Rolled back. Run rollback.sh again to return to the newer release."
(( WITH_DB )) && echo "The database from before the rollback is kept as $KEEP_NAME; drop it when it is no longer needed."
exit 0
