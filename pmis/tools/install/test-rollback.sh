#!/usr/bin/env bash
# Tests the code-only path of rollback.sh with temporary folders and a fake systemctl (no root, no database): the API and the web app swap to the previous release, a second run swaps back, a missing previous release stops it, --with-db refuses without a dump. ARCH46-20261221-41: a failing or missing post-rollback health gate, a missing previous web release, and an unknown option are explicit non-zero failures (never a success exit), every run writes an audit line, and a configured alert command runs on failure. Run: tools/install/test-rollback.sh
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
ok() { echo "ok   $1"; }; bad() { echo "FAIL $1" >&2; exit 1; }
printf '#!/usr/bin/env bash\necho "$*" >> "%s/calls"\n' "$T" > "$T/fakectl"; chmod +x "$T/fakectl"
printf '#!/usr/bin/env bash\nexit 0\n' > "$T/health-ok"; chmod +x "$T/health-ok"
printf '#!/usr/bin/env bash\nexit 1\n' > "$T/health-bad"; chmod +x "$T/health-bad"
mkdir -p "$T/api" "$T/api.old" "$T/web" "$T/web.old"; echo new > "$T/api/v"; echo old > "$T/api.old/v"; echo new > "$T/web/v"; echo old > "$T/web.old/v"
echo 2.0.0 > "$T/api/VERSION"; echo 1.0.0 > "$T/api.old/VERSION"; echo 2.0.0 > "$T/web/VERSION"; echo 1.0.0 > "$T/web.old/VERSION"
run() { ROLLBACK_TEST=1 API_ROOT="$T/api" WEB_ROOT="$T/web" SYSTEMCTL="$T/fakectl" BACKUP_DIR="$T/none" CONF="$T/none.conf" HEALTH_GATE="${HEALTH_GATE:-$T/health-ok}" ROLLBACK_LOG="$T/rollback.log" ROLLBACK_ALERT_CMD="${ROLLBACK_ALERT_CMD:-}" bash "$HERE/rollback.sh" "$@"; }
run >/dev/null
[[ $(cat "$T/api/v") == old && $(cat "$T/api.old/v") == new && $(cat "$T/web/v") == old && $(cat "$T/web.old/v") == new ]] && ok "API and web app go back to the previous release" || bad "swap"
grep -q '^stop sham-api sham-worker$' "$T/calls" && grep -q '^start sham-api sham-worker$' "$T/calls" && ok "API and worker stopped and started" || bad "service calls"
grep -q 'result=ok .*api=2.0.0->1.0.0 web=2.0.0->1.0.0' "$T/rollback.log" && ok "audit line records versions and result" || bad "audit line"
run >/dev/null
[[ $(cat "$T/api/v") == new && $(cat "$T/web/v") == new ]] && ok "a second run returns to the newer release" || bad "swap back"
# ARCH46-41: health gate failure after the swap is a failure exit, audited and alerted, never exit 0.
if HEALTH_GATE="$T/health-bad" ROLLBACK_ALERT_CMD="cat >> $T/alerts" run >/dev/null 2>&1; then bad "failing health gate exited success"; else ok "failing health gate exits non-zero"; fi
grep -q 'result=failed-exit-1' "$T/rollback.log" && ok "health failure is audited" || bad "health failure audit"
grep -q 'result=failed-exit-1' "$T/alerts" && ok "alert command ran on failure" || bad "alert command"
run >/dev/null  # swap back to new after the failed-health run left the old release in place
[[ $(cat "$T/api/v") == new ]] && ok "state restored after health-failure case" || bad "state after health failure"
if HEALTH_GATE="$T/no-such-gate" run >/dev/null 2>&1; then bad "missing health gate accepted"; else ok "missing health gate refuses before swapping"; fi
[[ $(cat "$T/api/v") == new ]] && ok "missing-gate refusal changed nothing" || bad "missing-gate refusal changed files"
rm -rf "$T/web.old"
if run >/dev/null 2>&1; then bad "missing previous web release accepted"; else ok "missing previous web release stops a half rollback"; fi
[[ $(cat "$T/api/v") == new ]] && ok "half-rollback refusal changed nothing" || bad "half-rollback refusal changed files"
mkdir -p "$T/web.old"; echo old > "$T/web.old/v"; echo 1.0.0 > "$T/web.old/VERSION"
rm -rf "$T/api.old"
if run >/dev/null 2>&1; then bad "no previous release accepted"; else ok "no previous API release stops it"; fi
mkdir -p "$T/api.old"
if run --with-db >/dev/null 2>&1; then bad "--with-db without a dump accepted"; else ok "--with-db without install.conf or dump stops before anything changes"; fi
[[ $(cat "$T/api/v") == new ]] && ok "nothing was swapped by the refused run" || bad "refused run changed files"
if run --bogus >/dev/null 2>&1; then bad "unknown option accepted"; else ok "unknown option refused"; fi
echo "rollback: all checks passed"
