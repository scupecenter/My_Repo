#!/usr/bin/env bash
# Regression check: the installer takes a whole-run lock before it changes anything, so two
# installs/updates cannot race the migrations, and each migration runs with a bounded lock wait
# and a database advisory lock. The lock block is extracted from install-ubuntu.sh and run against
# a throw-away lock file; nothing is installed or applied.
# Run: tools/install/test-migration-lock.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
script="$here/install-ubuntu.sh"
fx=$(mktemp -d); trap 'rm -rf "$fx"' EXIT
sed -n '/# BEGIN install-lock/,/# END install-lock/p' "$script" > "$fx/lock-block.sh"
[[ -s $fx/lock-block.sh ]] || { echo "FAIL: no install-lock block in install-ubuntu.sh" >&2; exit 1; }
# A holder that takes the lock exactly as the installer does, then waits.
cat > "$fx/holder.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
die() { printf 'xx %s\n' "$*" >&2; exit 1; }
. "$1"
echo locked
exec sleep 30
EOF
SHAM_INSTALL_LOCK="$fx/install.lock" bash "$fx/holder.sh" "$fx/lock-block.sh" > "$fx/holder.out" &
holder=$!
trap 'kill "$holder" 2>/dev/null || true; rm -rf "$fx"' EXIT
for _ in $(seq 1 50); do grep -q locked "$fx/holder.out" && break; sleep 0.1; done
grep -q locked "$fx/holder.out" || { echo "FAIL: lock holder never took the lock" >&2; exit 1; }
# A second run must refuse, naming the cause, while the first holds the lock.
if SHAM_INSTALL_LOCK="$fx/install.lock" bash "$fx/holder.sh" "$fx/lock-block.sh" > "$fx/second.out" 2>&1; then
  echo "FAIL: a second installer took the lock while the first held it" >&2; exit 1
fi
grep -q "Another install or update is already running" "$fx/second.out" \
  || { echo "FAIL: the second run refused without naming the running install" >&2; cat "$fx/second.out" >&2; exit 1; }
# Once the holder exits the lock is free again (kernel release, no stale lock file to clear).
kill "$holder"; wait "$holder" 2>/dev/null || true
SHAM_INSTALL_LOCK="$fx/install.lock" bash -c '
  set -euo pipefail
  die() { printf "xx %s\n" "$*" >&2; exit 1; }
  . "$1"' _ "$fx/lock-block.sh" \
  || { echo "FAIL: the lock stayed held after the holder exited" >&2; exit 1; }
# Each migration: bounded lock wait and the advisory lock inside its transaction.
grep -q "SET LOCAL lock_timeout = '60s'; SELECT pg_advisory_xact_lock(727001, 1);" "$script" \
  || { echo "FAIL: migrations no longer run with the bounded lock wait and advisory lock" >&2; exit 1; }
echo "ok: one installer at a time; migrations wait at most 60 s for a lock and serialise in the database"
