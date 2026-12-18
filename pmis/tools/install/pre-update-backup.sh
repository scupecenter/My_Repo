#!/usr/bin/env bash
# PMO/PMIS: copy of the database taken by the installer before an update touches it (pg_dump, custom format), kept for rollback.sh.
#   pre-update-backup.sh <database> <port>
# Writes $BACKUP_DIR/<database>-<UTC time>.dump (owner and privileges kept, so a restore brings the grants back), checks that pg_restore can read it,
# and keeps the newest KEEP files (default 3). Prints the file name. Run as root; the dump runs as the postgres user.
set -euo pipefail
_install_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; . "$_install_dir/lib-system-identifier.sh"  # installation names derived from the one identifier registry
DB=${1:?usage: pre-update-backup.sh <database> <port>}
PORT=${2:?usage: pre-update-backup.sh <database> <port>}
BACKUP_DIR=${BACKUP_DIR:-$SYSTEM_BACKUP_DIR/pre-update}
KEEP=${KEEP:-3}
[[ $DB =~ ^[A-Za-z0-9_]+$ ]] || { echo "pre-update-backup: bad database name" >&2; exit 2; }
[[ $KEEP =~ ^[1-9][0-9]*$ ]] || { echo "pre-update-backup: KEEP must be a positive number" >&2; exit 2; }
install -d -m 700 -o postgres -g postgres "$(dirname "$BACKUP_DIR")" "$BACKUP_DIR"
OUT="$BACKUP_DIR/$DB-$(date -u +%Y%m%dT%H%M%SZ).dump"
if ! sudo -u postgres pg_dump -p "$PORT" -Fc -f "$OUT" "$DB"; then rm -f "$OUT"; echo "pre-update-backup: pg_dump failed" >&2; exit 1; fi
if ! sudo -u postgres pg_restore -l "$OUT" >/dev/null; then rm -f "$OUT"; echo "pre-update-backup: the dump cannot be read back" >&2; exit 1; fi
chmod 600 "$OUT"
# keep the newest $KEEP dumps of this database
# shellcheck disable=SC2012
ls -1t "$BACKUP_DIR/$DB"-*.dump 2>/dev/null | tail -n +"$((KEEP + 1))" | while read -r old; do rm -f -- "$old"; done
echo "$OUT"
