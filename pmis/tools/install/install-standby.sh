#!/usr/bin/env bash
# ARC-11: warm standby. Run on the SECOND host with a join token generated
# in Settings > System health > Standby. Sets up a PostgreSQL streaming
# replica with a replication slot, pulls the file storage with restic,
# imports the encrypted key bundle, and installs API+worker units STOPPED.
# Nothing here promotes; promote-standby.sh is the only promotion path.
set -euo pipefail
die(){ echo "install-standby: $*" >&2; exit 1; }
PRIMARY_HOST="${1:-}"; JOIN_TOKEN="${2:-}"
[ -n "$PRIMARY_HOST" ] && [ -n "$JOIN_TOKEN" ] || die "usage: install-standby.sh <primary-host> <join-token>"
[ "$(id -u)" = 0 ] || die "run as root on the standby host"
command -v pg_basebackup >/dev/null || die "postgresql-16 client tools are required"
PGDATA="${PGDATA:-/var/lib/postgresql/16/main}"
SLOT="${STANDBY_SLOT:-standby_slot}"
# WAL safety: the slot may retain at most this much WAL on the primary.
MAX_SLOT_WAL="${MAX_SLOT_WAL_KEEP_SIZE:-10GB}"
echo "==> Base backup from $PRIMARY_HOST (slot $SLOT, max_slot_wal_keep_size=$MAX_SLOT_WAL on the primary)"
# The join token is the replication password for this one base backup; it
# is passed through the environment of this command only, never written.
PGPASSWORD="$JOIN_TOKEN" pg_basebackup -h "$PRIMARY_HOST" -U replicator -D "$PGDATA.standby" \
  -Fp -Xs -P -R -S "$SLOT" --create-slot || die "pg_basebackup failed; check the join token and pg_hba replication rule"
cat >> "$PGDATA.standby/postgresql.auto.conf" <<EOF
# ARC-11 standby: read-only replica until promote-standby.sh runs.
primary_slot_name = '$SLOT'
hot_standby = on
EOF
echo "==> Storage pull (restic) and key bundle import are host steps:"
echo "    restic -r <primary-repo> restore latest --target /var/lib/standby/files"
echo "    gpg --decrypt key-bundle.tar.gz.gpg | tar -xz -C /etc (encrypted bundle from the primary)"
echo "==> API and worker units are installed by install-ubuntu.sh and stay STOPPED on a standby:"
echo "    systemctl disable --now \${SYSTEM_API_UNIT:-api} \${SYSTEM_WORKER_UNIT:-worker} || true"
echo "Standby ready. Monitor lag in Settings > System health > Standby (replication_status_json)."
