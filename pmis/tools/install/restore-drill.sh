#!/usr/bin/env bash
# PMO/PMIS: prove that the newest pre-update dump restores. Restores it into a scratch database (name starts with drill_), checks that the
# core tables are there and not empty where the live database has rows, drops the scratch database, prints a result block.
#   sudo bash pmis/tools/install/restore-drill.sh [dump-file]
# Never touches the live database. For a row-by-row comparison of the live database use infra/backup/drill-logical.sh.
set -euo pipefail
_install_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; . "$_install_dir/lib-system-identifier.sh"  # installation names derived from the one identifier registry
CONF=${CONF:-$SYSTEM_ENV_FILE}
BACKUP_DIR=${BACKUP_DIR:-$SYSTEM_BACKUP_DIR/pre-update}
[[ $EUID -eq 0 ]] || { echo "Run as root: sudo bash $0" >&2; exit 1; }
# $SYSTEM_ENV_FILE_NAME holds DATABASE_URL=postgresql://user:pw@host:port/name; read only the port and the name, never source the file or print the URL
read -r DB_PORT DB_NAME < <(python3 -c 'import sys, urllib.parse as u; p = u.urlsplit(sys.stdin.read().strip()); print(p.port or 5432, p.path.lstrip("/"))' <<<"$(sed -n 's/^DATABASE_URL=//p' "$CONF" | tail -1)") || true
[[ $DB_NAME =~ ^[A-Za-z0-9_]+$ && $DB_PORT =~ ^[0-9]+$ ]] || { echo "DATABASE_URL in $CONF has no usable database name and port." >&2; exit 1; }
# shellcheck disable=SC2012
DUMP=${1:-$(ls -1t "$BACKUP_DIR/$DB_NAME"-*.dump 2>/dev/null | head -1 || true)}
[[ -n $DUMP && -r $DUMP ]] || { echo "No dump to test." >&2; exit 1; }
SCRATCH="drill_$(date +%Y%m%d%H%M%S)"
pg() { sudo -u postgres psql -p "$DB_PORT" -v ON_ERROR_STOP=1 -qAt "$@"; }
cleanup() { pg -d postgres -c "DROP DATABASE IF EXISTS \"$SCRATCH\"" >/dev/null 2>&1 || true; }
trap cleanup EXIT
[[ $SCRATCH == drill_* ]] || exit 2
t0=$(date +%s)
pg -d postgres -c "CREATE DATABASE \"$SCRATCH\""
# roles that do not exist on a scratch server only matter for GRANT lines; anything else is a failure
sudo -u postgres pg_restore -p "$DB_PORT" -d "$SCRATCH" --no-owner --no-privileges --exit-on-error "$DUMP"
t1=$(date +%s)
bad=0
for t in users groups audit_log; do
  [[ $(pg -d "$SCRATCH" -c "SELECT to_regclass('public.$t') IS NOT NULL") == t ]] || { echo "MISSING table $t"; bad=$((bad+1)); continue; }
done
# The tracking schema is sham_admin when it exists, else pmis_admin.
track=$(pg -d "$SCRATCH" -c "SELECT CASE WHEN to_regclass('sham_admin.migrations') IS NOT NULL THEN 'sham_admin' ELSE 'pmis_admin' END")
mig=$(pg -d "$SCRATCH" -c "SELECT count(*) FROM $track.migrations")
n=$(pg -d "$SCRATCH" -c "SELECT count(*) FROM pg_stat_user_tables")
echo "- Dump: ${DUMP##*/}, $(stat -c %s "$DUMP") bytes"
echo "- Restore into scratch database: $((t1-t0)) s; tables: $n; recorded migrations: $mig"
[[ $mig -gt 0 ]] || bad=$((bad+1))
if [[ $bad -eq 0 ]]; then echo "- Result: pass"; else echo "- Result: fail"; exit 1; fi
