#!/usr/bin/env bash
# PMO/PMIS: run the logical restore drill and append its record entry to
# infra/restore-drill.md in the template shape, so a drill is never run
# without its record (and a record is never written without a drill).
# Usage: OPERATOR="name" PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres \
#   restore-drill-record.sh <source-database> [scratch-location-label]
# The drill itself (drill-logical.sh) dumps the source, restores into a
# generated drill_* scratch database, compares every table row count,
# and drops the scratch database. This wrapper only records the outcome:
# date, operator, scratch location, durations and result. No secret is
# written. A failed drill is recorded as fail and exits non-zero.
# This is the logical drill; the quarterly server drill (pgBackRest +
# restic repositories, keys, RTO on the production host) still needs its
# own signed entry in the same file.
set -uo pipefail
SRC=${1:?usage: restore-drill-record.sh <source-database> [scratch-location-label]}
OPERATOR=${OPERATOR:?set OPERATOR to the person running the drill}
SCRATCH_LABEL=${2:-scratch database on this host}
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RECORD="$HERE/../restore-drill.md"
[[ -f $RECORD ]] || { echo "restore-drill-record: $RECORD not found" >&2; exit 2; }
OUT=$(mktemp /tmp/restore-drill-XXXXXX.log)
trap 'rm -f "$OUT"' EXIT
t0=$(date +%s)
if bash "$HERE/drill-logical.sh" "$SRC" >"$OUT" 2>&1; then RESULT=pass; else RESULT=fail; fi
t1=$(date +%s)
{
  echo ""
  echo "### $(date +%F), logical drill (restore-drill-record.sh)"
  echo ""
  echo "- Date and operator: $(date +%F), $OPERATOR"
  echo "- Server and scratch location: $SCRATCH_LABEL (generated drill_* scratch database, dropped by the script)"
  sed 's/^/- /' "$OUT" | sed 's/^- - /- /'
  echo "- Total drill duration: $((t1 - t0)) s"
  echo "- Result: $RESULT"
} >>"$RECORD"
cat "$OUT"
echo "restore-drill-record: entry appended to infra/restore-drill.md (result: $RESULT)"
[[ $RESULT == pass ]]
