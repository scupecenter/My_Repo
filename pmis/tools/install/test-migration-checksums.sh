#!/usr/bin/env bash
# Regression check for migration-checksums.sh: backfill on first run, a match passes, a changed file stops,
# a migration no longer shipped is skipped, verify-only writes nothing. Runs against fixture files and a stub
# database; nothing is installed or applied. Run: tools/install/test-migration-checksums.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
fx=$(mktemp -d); trap 'rm -rf "$fx"' EXIT
mkdir -p "$fx/migrations/0001_alpha" "$fx/migrations/0002_beta" "$fx/migrations/0003_gamma"
echo "select 1;" > "$fx/migrations/0001_alpha/migration.sql"
echo "select 2;" > "$fx/migrations/0002_beta/migration.sql"
echo "select 3;" > "$fx/migrations/0003_gamma/migration.sql"
printf '0001_alpha\n0002_beta\n0003_gamma\n0004_gone\n' > "$fx/db_names"   # 0004_gone has no shipped file
: > "$fx/db_sums"

export DB_NAME=fixture DB_PORT=1 MIGRATIONS_DIR="$fx/migrations" SHAM_FX="$fx"
die() { echo "DIE: $*" >&2; exit 1; }
psql_su() {
  local sql=${*: -1}
  case "$sql" in
    "SELECT to_regclass('sham_admin.migrations') IS NOT NULL") cat "$SHAM_FX/db_track" 2>/dev/null || true ;;
    "SELECT name FROM "*".migrations ORDER BY name") cat "$SHAM_FX/db_names" ;;
    "SELECT sha256 FROM "*".sham_migration_checksums WHERE name = '"*)
      local n=${sql##*name = \'}; n=${n%\'*}; grep "^$n " "$SHAM_FX/db_sums" | cut -d' ' -f2 || true ;;
    "INSERT INTO "*".sham_migration_checksums"*)
      local n s; n=$(echo "$sql" | sed -E "s/.*VALUES \('([^']*)', '([0-9a-f]+)'.*/\1/"); s=$(echo "$sql" | sed -E "s/.*VALUES \('([^']*)', '([0-9a-f]+)'.*/\2/")
      echo "$sql" | sed -E "s/^INSERT INTO ([a-z_]+)\..*/\1/" >> "$SHAM_FX/db_schemas"
      grep -q "^$n " "$SHAM_FX/db_sums" || echo "$n $s" >> "$SHAM_FX/db_sums" ;;
    "CREATE TABLE IF NOT EXISTS "*".sham_migration_checksums"*) : ;;
    *) echo "stub psql_su: unexpected SQL: $sql" >&2; exit 1 ;;
  esac
}
source "$here/migration-checksums.sh"

fail() { echo "FAIL: $*" >&2; exit 1; }

# 1. first run: all three shipped migrations get a checksum (trust on first use), the unshipped one is skipped
out=$(SHAM_BACKFILL=1 sham_verify) || fail "first run died: $out"
[[ $(wc -l < "$fx/db_sums") == 3 ]] || fail "expected 3 recorded checksums, got: $(cat "$fx/db_sums")"
grep -q "0004_gone" "$fx/db_sums" && fail "unshipped migration was recorded"
[[ $out == *"trust on first use"* ]] || fail "first run did not log the backfill: $out"

# 2. second run: everything matches, nothing changes, no output
out=$(SHAM_BACKFILL=1 sham_verify) || fail "second run died: $out"
[[ -z $out ]] || fail "second run should be quiet, got: $out"

# 3. a changed shipped file stops the verify with a clear message
echo "select 99;" > "$fx/migrations/0002_beta/migration.sql"
if out=$(SHAM_BACKFILL=1 sham_verify 2>&1); then fail "a changed file did not stop the verify"; fi
[[ $out == *"0002_beta was applied from a different file"* ]] || fail "unclear mismatch message: $out"
echo "select 2;" > "$fx/migrations/0002_beta/migration.sql"

# 4. verify-only (SHAM_BACKFILL=0): a missing checksum is reported with exit 2 and nothing is written
: > "$fx/db_sums"
rc=0; out=$(SHAM_BACKFILL=0 sham_verify) || rc=$?
[[ $rc == 2 ]] || fail "verify-only should exit 2 on unrecorded migrations, got $rc ($out)"
[[ ! -s $fx/db_sums ]] || fail "verify-only wrote a checksum"
[[ $out == *"no stored checksum yet"* ]] || fail "verify-only did not report the missing rows: $out"

# 5. sham_record is idempotent: an existing row wins
SHAM_BACKFILL=1 sham_verify >/dev/null
before=$(cat "$fx/db_sums")
sham_record 0001_alpha "$fx/migrations/0003_gamma/migration.sql" test
[[ $(cat "$fx/db_sums") == "$before" ]] || fail "sham_record overwrote an existing row"
[[ $(sort -u "$fx/db_schemas") == pmis_admin ]] || fail "before the rename the checksums should resolve to pmis_admin: $(cat "$fx/db_schemas")"

# 6. after migration 8854 renames pmis_admin to sham_admin the same helpers resolve to sham_admin
echo t > "$fx/db_track"
: > "$fx/db_sums"; : > "$fx/db_schemas"
out=$(SHAM_BACKFILL=1 sham_verify) || fail "sham-schema run died: $out"
[[ $(wc -l < "$fx/db_sums") == 3 ]] || fail "sham-schema run did not record 3 checksums: $(cat "$fx/db_sums")"
[[ $(sort -u "$fx/db_schemas") == sham_admin ]] || fail "after the rename the checksums should resolve to sham_admin: $(cat "$fx/db_schemas")"

echo "ok: checksum backfill, match, mismatch stop, unshipped skip, verify-only and tracking-schema resolution all behave"
