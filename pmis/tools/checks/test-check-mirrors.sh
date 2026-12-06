#!/usr/bin/env bash
# Self-test for check-mirrors.sh: builds a synthetic tree and checks the ok case plus every failure case,
# including the malformed directory name that used to print a shell arithmetic error and still exit 0.
# Run from anywhere:  bash pmis/tools/checks/test-check-mirrors.sh
set -euo pipefail
CHECK="$(cd "$(dirname "$0")" && pwd)/check-mirrors.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/pmis/apps/api/prisma/migrations/1291_ok" "$tmp/pmis/apps/api/prisma/migrations/0001_old" "$tmp/pmis/db/sql"
echo 'SELECT 1;' > "$tmp/pmis/apps/api/prisma/migrations/1291_ok/migration.sql"
echo 'SELECT 1;' > "$tmp/pmis/db/sql/1291_ok.sql"
echo 'SELECT 0;' > "$tmp/pmis/apps/api/prisma/migrations/0001_old/migration.sql"
run() { (cd "$tmp" && bash "$CHECK"); }
expect_ok() { out=$(run) || { echo "FAIL ($1): expected exit 0, got: $out"; exit 1; }; [ "$out" = "mirrors ok" ] || { echo "FAIL ($1): $out"; exit 1; }; }
expect_fail() {
  if out=$(run 2>&1); then echo "FAIL ($1): expected a failure, got exit 0: $out"; exit 1; fi
  case "$out" in *"$2"*) ;; *) echo "FAIL ($1): expected '$2' in: $out"; exit 1 ;; esac
  case "$out" in *"invalid integer"*|*"value too great"*) echo "FAIL ($1): shell arithmetic error leaked: $out"; exit 1 ;; esac
}
expect_ok "clean tree"
mkdir -p "$tmp/pmis/apps/api/prisma/migrations/2fa_thing"
expect_fail "digit-letter directory" "malformed migration directory: 2fa_thing"
rmdir "$tmp/pmis/apps/api/prisma/migrations/2fa_thing"
mkdir -p "$tmp/pmis/apps/api/prisma/migrations/_bad"
expect_fail "underscore directory" "malformed migration directory: _bad"
rmdir "$tmp/pmis/apps/api/prisma/migrations/_bad"
echo 'SELECT 2;' > "$tmp/pmis/db/sql/1291_ok.sql"
expect_fail "mirror differs" "mirror differs"
echo 'SELECT 1;' > "$tmp/pmis/db/sql/1291_ok.sql"
rm "$tmp/pmis/db/sql/1291_ok.sql"
expect_fail "missing mirror" "missing mirror"
echo 'SELECT 1;' > "$tmp/pmis/db/sql/1291_ok.sql"
echo 'SELECT 3;' > "$tmp/pmis/db/sql/1292_orphan.sql"
expect_fail "orphan mirror" "orphan mirror"
rm "$tmp/pmis/db/sql/1292_orphan.sql"
expect_ok "clean again"
echo "check-mirrors self-test: ok"
