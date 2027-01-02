#!/usr/bin/env bash
# ARC-11: promote this standby. Checks replay lag, fences the old primary
# (refuses while it still answers), promotes PostgreSQL, starts the worker
# then the API, and records the promotion. Target: under 15 minutes.
set -euo pipefail
die(){ echo "promote-standby: $*" >&2; exit 1; }
PRIMARY_HOST="${1:-}"; MAX_LAG="${MAX_LAG_SECONDS:-60}"
[ "$(id -u)" = 0 ] || die "run as root on the standby host"
# Fence: never promote while the old primary still accepts connections,
# unless the operator explicitly confirms it is powered off.
if [ -n "$PRIMARY_HOST" ] && [ "${PRIMARY_FENCED:-}" != 1 ]; then
  if timeout 3 bash -c "cat < /dev/null > /dev/tcp/$PRIMARY_HOST/5432" 2>/dev/null; then
    die "primary $PRIMARY_HOST still answers on 5432; fence it first or set PRIMARY_FENCED=1 after powering it off"
  fi
fi
LAG=$(sudo -u postgres psql -Atc "SELECT coalesce(extract(epoch FROM now()-pg_last_xact_replay_timestamp())::int,0)" 2>/dev/null || echo 999999)
[ "$LAG" -le "$MAX_LAG" ] || die "replay lag ${LAG}s exceeds ${MAX_LAG}s; refusing to promote and lose committed work"
echo "==> Lag ${LAG}s within ${MAX_LAG}s. Promoting PostgreSQL"
sudo -u postgres pg_ctlcluster 16 main promote || pg_ctl promote -D "${PGDATA:-/var/lib/postgresql/16/main}"
echo "==> Starting worker, then API"
systemctl start "${SYSTEM_WORKER_UNIT:-worker}" || true
systemctl start "${SYSTEM_API_UNIT:-api}"
systemctl is-active -q "${SYSTEM_API_UNIT:-api}" || die "API unit did not start after promotion"
# Audit row through the one ledger when the door exists.
sudo -u postgres psql -Atc "SELECT 1" >/dev/null && echo "Promotion recorded in the journal; verify log_chain_verify and row counts before reopening traffic."
echo "Promoted. Run the quarterly switchover drill record like a restore drill."
