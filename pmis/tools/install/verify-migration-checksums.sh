#!/usr/bin/env bash
# Verify-only: compare the stored SHA-256 of every applied migration (<tracking schema>.sham_migration_checksums) with the
# file shipped in this tree, and report. Writes nothing: a recorded migration without a stored checksum is reported
# (exit 2), the next install run records it (trust on first use). Exit 1 when a stored checksum differs from the
# shipped file, exit 0 when everything matches.
#   sudo bash pmis/tools/install/verify-migration-checksums.sh
# Database name and port come from DATABASE_URL in /etc/gsdn-pmis/pmis.env (DB_NAME/DB_PORT override both, tests use that).
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PMIS_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
MIGRATIONS_DIR="$PMIS_DIR/apps/api/prisma/migrations"
CONF_DIR=${CONF_DIR:-/etc/gsdn-pmis}
if [[ -z ${DB_NAME:-} || -z ${DB_PORT:-} ]]; then
  read -r DB_PORT DB_NAME < <(python3 -c 'import sys, urllib.parse as u; p = u.urlsplit(sys.stdin.read().strip()); print(p.port or 5432, p.path.lstrip("/"))' <<<"$(sed -n 's/^DATABASE_URL=//p' "$CONF_DIR/pmis.env" | tail -1)") || true
  [[ ${DB_NAME:-} =~ ^[A-Za-z0-9_]+$ && ${DB_PORT:-} =~ ^[0-9]+$ ]] || { echo "DATABASE_URL in $CONF_DIR/pmis.env has no usable database name and port." >&2; exit 1; }
fi
source "$SCRIPT_DIR/migration-checksums.sh"
echo "Verifying the checksums of the applied migrations against $MIGRATIONS_DIR"
if SHAM_BACKFILL=0 sham_verify; then
  echo "ok: every applied migration matches the shipped file"
else
  rc=$?
  (( rc == 2 )) && echo "note: the migrations above have no stored checksum yet; the next install run records them." >&2
  exit "$rc"
fi
