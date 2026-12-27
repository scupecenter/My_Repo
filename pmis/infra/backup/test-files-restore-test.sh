#!/usr/bin/env bash
# Tests files-restore-test.sh with a fake restic (no repository needed): a fresh snapshot and matching sizes pass; an old snapshot, a size mismatch
# and a failing check fail. Run: infra/backup/test-files-restore-test.sh
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin"; echo pw > "$T/pw"
cat > "$T/bin/restic" <<'R'
#!/usr/bin/env bash
case $1 in
  snapshots) printf '[{"time":"%s"}]\n' "$(date -u -d "-${SNAP_AGE_H:-1} hours" +%Y-%m-%dT%H:%M:%S.000000000Z)" ;;
  check) [[ ${CHECK_FAIL:-0} == 1 ]] && { echo broken; exit 1; }; echo ok ;;
  ls) for i in 1 2 3; do printf '{"type":"file","path":"/store/f%s","size":%s}\n' "$i" "$((i*10))"; done; echo '{"type":"dir","path":"/store"}' ;;
  restore) shift; tgt=''; while [[ $# -gt 0 ]]; do [[ $1 == --target ]] && tgt=$2; shift; done
    for i in 1 2 3; do mkdir -p "$tgt/store"; head -c "$((i*10 + ${SIZE_SKEW:-0}))" /dev/zero > "$tgt/store/f$i"; done ;;
esac
R
chmod +x "$T/bin/restic"
run() { env PATH="$T/bin:$PATH" RESTIC_REPOSITORY=x RESTIC_PASSWORD_FILE="$T/pw" FILES_RESTORE_TEST_TMP="$T" "$@" bash "$HERE/files-restore-test.sh" >"$T/out" 2>&1; }
ok() { echo "ok   $1"; }; bad() { echo "FAIL $1" >&2; cat "$T/out" >&2; exit 1; }
run env SNAP_AGE_H=2 && ok "a fresh snapshot with matching sizes passes" || bad "good run failed"
run env SNAP_AGE_H=72 && bad "an old snapshot passed" || ok "an old snapshot fails"
run env SIZE_SKEW=1 && bad "a size mismatch passed" || ok "a size mismatch fails"
run env CHECK_FAIL=1 && bad "a failing check passed" || ok "a failing repository check fails"
# Point 28: while another run holds the lock, a second run refuses at once.
( flock -x 9; run env SNAP_AGE_H=2 && bad "a second run passed while the lock was held" || ok "a second run refuses while the lock is held" ) 9>"$T/files-restore-test.lock"
echo "files-restore-test: all checks passed"
