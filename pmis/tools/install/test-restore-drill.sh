#!/usr/bin/env bash
# Refusal-path tests for restore-drill.sh (ARCH46-20261221-40): no dump, a stale dump, a missing/empty stored-files
# tree and files running ahead of the dump in strict mode all fail explicitly, write an audit line and run the alert
# command. The positive restore path needs PostgreSQL and is proven by infra/backup/test-db-backup.sh on a throw-away
# cluster plus the scheduled drill itself; these cases stop before any database is touched. Run: tools/install/test-restore-drill.sh
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
ok() { echo "ok   $1"; }; bad() { echo "FAIL $1" >&2; exit 1; }
mkdir -p "$T/backups" "$T/files"
printf 'DATABASE_%s=postgres://u:p@127.0.0.1:5432/sham\n' URL > "$T/install.conf"
run() { DRILL_TEST=1 CONF="$T/install.conf" BACKUP_DIR="$T/backups" DRILL_LOG="$T/drill.log" DRILL_ALERT_CMD="cat >> $T/alerts" bash "$HERE/restore-drill.sh" "$@"; }
if run >/dev/null 2>&1; then bad "no dump accepted"; else ok "no dump fails explicitly"; fi
grep -q 'result=fail detail=no-dump' "$T/drill.log" && ok "no-dump failure audited" || bad "no-dump audit"
grep -q 'detail=no-dump' "$T/alerts" && ok "alert command ran on failure" || bad "alert on failure"
echo dump > "$T/backups/sham-old.dump"; touch -d '90 days ago' "$T/backups/sham-old.dump"
if DRILL_MAX_DUMP_AGE_DAYS=35 run "$T/backups/sham-old.dump" >/dev/null 2>&1; then bad "stale dump accepted"; else ok "stale dump fails the freshness limit"; fi
grep -q 'detail=stale-dump' "$T/drill.log" && ok "stale dump audited" || bad "stale audit"
echo dump > "$T/backups/sham-fresh.dump"
if DRILL_FILES_DIR="$T/no-such-files" run "$T/backups/sham-fresh.dump" >/dev/null 2>&1; then bad "missing files tree accepted"; else ok "missing stored-files tree fails"; fi
if DRILL_FILES_DIR="$T/files" run "$T/backups/sham-fresh.dump" >/dev/null 2>&1; then bad "empty files tree accepted"; else ok "empty stored-files tree fails"; fi
echo stored > "$T/files/doc.bin"; touch -d '10 days ago' "$T/backups/sham-fresh.dump"
if DRILL_FILES_DIR="$T/files" DRILL_FILES_STRICT=1 DRILL_FILES_TOLERANCE_HOURS=48 run "$T/backups/sham-fresh.dump" >/dev/null 2>&1; then bad "files ahead of dump accepted in strict mode"; else ok "files/dump time inconsistency fails in strict mode"; fi
grep -q 'detail=files-skew' "$T/drill.log" && ok "time inconsistency audited" || bad "skew audit"
echo "restore-drill: all checks passed"

# Circuit breaker + dead letter: failures park a dead letter and count; at the threshold the circuit
# opens and the next run fails fast (still audited + alerted); a forced probe runs the real checks.
run2() { DRILL_TEST=1 CONF="$T/install.conf" BACKUP_DIR="$T/backups" DRILL_LOG="$T/drill2.log" DRILL_DEAD_LETTER="$T/dead-letter" DRILL_STATE="$T/state" DRILL_ALERT_CMD="cat >> $T/alerts2" bash "$HERE/restore-drill.sh" "$@"; }
rm -f "$T/backups"/*.dump
if run2 >/dev/null 2>&1; then bad "circuit setup run accepted"; fi
[[ -s $T/dead-letter ]] && ok "failure parked in the dead letter" || bad "dead letter parked"
grep -q 'failures=1' "$T/state" && ok "failure counted in the circuit state" || bad "circuit count"
if run2 >/dev/null 2>&1; then bad "second failure accepted"; fi
if run2 >/dev/null 2>&1; then bad "third failure accepted"; fi
grep -q 'failures=3' "$T/state" && ok "threshold reached" || bad "threshold count"
if run2 >/dev/null 2>&1; then bad "open circuit accepted"; else ok "open circuit fails fast"; fi
grep -q 'detail=circuit-open' "$T/drill2.log" && ok "open circuit audited" || bad "circuit audit"
grep -q 'detail=circuit-open' "$T/alerts2" && ok "open circuit alerted, never silent" || bad "circuit alert"
grep -q 'failures=3' "$T/state" && ok "open-circuit refusal does not inflate the count" || bad "circuit count stable"
if DRILL_CIRCUIT_FORCE=1 run2 >/dev/null 2>&1; then bad "forced probe accepted without a dump"; else ok "forced half-open probe runs the real checks"; fi
grep -q 'detail=no-dump' "$T/drill2.log" && ok "probe reached the dump check" || bad "probe check"
echo "restore-drill circuit/dead-letter: all checks passed"
