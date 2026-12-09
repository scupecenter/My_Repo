#!/usr/bin/env bash
# HOLD-FINAL-TESTS: ordered runner of the final test suite.
# Runs what the current host can run and records every other item PENDING
# with its precondition. Never skips silently. Items 9 (F-01 transfer) and
# 10 (S-13b) refuse to run unless every earlier item is PASS in this file.
set -u
OUT=${FINAL_TESTS_OUT:-/tmp/final-tests-$(date +%Y%m%d-%H%M).md}
REPO_ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
API_DIR="$REPO_ROOT/apps/api"
DBSEC_DIR="$REPO_ROOT/tests/db-security"

echo "# Final test suite run $(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$OUT"
echo "" >> "$OUT"
echo "| # | Item | Result | Note |" >> "$OUT"
echo "|---|---|---|---|" >> "$OUT"

record() { echo "| $1 | $2 | $3 | $4 |" >> "$OUT"; }

# 1 XL-6 + XL-7: unit suites of web and api (export lanes covered there)
if [ -d "$API_DIR" ] && command -v npm >/dev/null 2>&1; then
  ( cd "$API_DIR" && npm run -s test ) >/tmp/ft-api.log 2>&1 \
    && record 1 "XL-6 + XL-7 (api unit suite)" PASS "see /tmp/ft-api.log" \
    || record 1 "XL-6 + XL-7 (api unit suite)" FAIL "see /tmp/ft-api.log"
else
  record 1 "XL-6 + XL-7 (api unit suite)" PENDING "needs the repo checkout with node_modules installed"
fi

# 2 LOAD-1: real-server load run, only on the production-like host
if [ "${LOAD1_HOST:-}" = "1" ] && [ -n "${TEST_PG_ADMIN_URL:-}" ]; then
  ( cd "$API_DIR" && LOAD_TEST=1 LOAD_OUT=/tmp/ft-load1.md npm run -s test:load ) >/tmp/ft-load1.log 2>&1 \
    && record 2 "LOAD-1" PASS "table in /tmp/ft-load1.md" \
    || record 2 "LOAD-1" FAIL "see /tmp/ft-load1.log"
else
  record 2 "LOAD-1" PENDING "needs the production-like host: set LOAD1_HOST=1 and TEST_PG_ADMIN_URL there"
fi

# 3 m177: Report Center + PDF load
record 3 "m177 (Report Center + PDF load)" PENDING "manual procedure, tools/final-tests/report-center-pdf-load.md"

# 4 FINAL-CHECK: real-data check
record 4 "FINAL-CHECK (real data)" PENDING "manual pass on a throw-away copy of the real data, checklist in README.md"

# 5 SEC-ASVS: db-security suite is the automated part; the worksheet is manual
if [ -f "$DBSEC_DIR/run.mjs" ] && [ -n "${TEST_PG_ADMIN_URL:-}" ]; then
  ( cd "$DBSEC_DIR" && node run.mjs ) >/tmp/ft-dbsec.log 2>&1 \
    && record 5 "SEC-ASVS (db-security suite part)" PASS "worksheet rows still manual; see /tmp/ft-dbsec.log" \
    || record 5 "SEC-ASVS (db-security suite part)" FAIL "see /tmp/ft-dbsec.log"
else
  record 5 "SEC-ASVS" PENDING "needs TEST_PG_ADMIN_URL for the db-security suite; the ASVS L3 + WSTG worksheet is manual"
fi

# 6 HOLD-F01-TRANSFER rehearsal
record 6 "HOLD-F01-TRANSFER (rehearsal)" PENDING "per the F-01 transfer doc"

# 7 N-139 mobile app
record 7 "N-139 (mobile app)" PENDING "manual pass per the N-139 scope"

# 8 IDENTITY-CENSUS at F-01 time
record 8 "IDENTITY-CENSUS" PENDING "taken at F-01 time"

# 9-10 run last: refuse unless 1-8 all PASS in this file
if grep -qE '^\| [1-8] \| [^|]* \| (PENDING|FAIL)' "$OUT"; then
  record 9 "F-01 transfer" REFUSED "items 1-8 not all PASS"
  record 10 "S-13b" REFUSED "items 1-8 not all PASS"
else
  record 9 "F-01 transfer" PENDING "manual, runs last"
  record 10 "S-13b" PENDING "manual, runs last"
fi

echo "results: $OUT"
