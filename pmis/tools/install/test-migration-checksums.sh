#!/usr/bin/env bash
# Regression check for migration-checksums.sh: backfill on first run, a match passes, a changed file stops,
# a migration no longer shipped is skipped, verify-only writes nothing, an allowlisted comment-only
# header correction is re-recorded (and only reported in verify-only mode). Runs against fixture files and a stub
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
    "UPDATE "*".sham_migration_checksums SET sha256 = '"*)
      local n s; n=$(echo "$sql" | sed -E "s/.*WHERE name = '([^']*)'.*/\1/"); s=$(echo "$sql" | sed -E "s/.*SET sha256 = '([0-9a-f]+)'.*/\1/")
      grep -v "^$n " "$SHAM_FX/db_sums" > "$SHAM_FX/db_sums.tmp" || true; echo "$n $s" >> "$SHAM_FX/db_sums.tmp"; mv "$SHAM_FX/db_sums.tmp" "$SHAM_FX/db_sums" ;;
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
[[ $(sort -u "$fx/db_schemas") == pmis_admin ]] || fail "with only pmis_admin present the checksums resolve to pmis_admin: $(cat "$fx/db_schemas")"

# 6. with sham_admin present the same helpers resolve to sham_admin
echo t > "$fx/db_track"
: > "$fx/db_sums"; : > "$fx/db_schemas"
out=$(SHAM_BACKFILL=1 sham_verify) || fail "sham-schema run died: $out"
[[ $(wc -l < "$fx/db_sums") == 3 ]] || fail "sham-schema run did not record 3 checksums: $(cat "$fx/db_sums")"
[[ $(sort -u "$fx/db_schemas") == sham_admin ]] || fail "with sham_admin present they resolve to sham_admin: $(cat "$fx/db_schemas")"

# 7. an allowlisted comment-only header correction is re-recorded, not a stop; verify-only only reports it.
# The real allowlist triples name real migrations, so the fixture stands in for the predicate here; the
# predicate itself is exact-match on name + old + new checksum (see migration-checksums.sh).
old_sum=$(printf 'select 2 old header;\n' | sha256sum | cut -d' ' -f1)
new_sum=$(sha256sum "$fx/migrations/0002_beta/migration.sql" | cut -d' ' -f1)
sed -i "s/^0002_beta .*/0002_beta $old_sum/" "$fx/db_sums"
sham_known_comment_fix() { [[ $1 == 0002_beta && $2 == "$old_sum" && $3 == "$new_sum" ]]; }
rc=0; out=$(SHAM_BACKFILL=0 sham_verify) || rc=$?
[[ $rc == 2 ]] || fail "verify-only should exit 2 on a pending re-record, got $rc ($out)"
[[ $out == *"pending re-record: 0002_beta"* ]] || fail "verify-only did not report the pending re-record: $out"
grep -q "^0002_beta $old_sum$" "$fx/db_sums" || fail "verify-only re-recorded a checksum"
out=$(SHAM_BACKFILL=1 sham_verify) || fail "re-record run died: $out"
[[ $out == *"checksum re-recorded for a comment-only header correction: 0002_beta"* ]] || fail "re-record was not logged: $out"
grep -q "^0002_beta $new_sum$" "$fx/db_sums" || fail "stored checksum was not re-recorded: $(cat "$fx/db_sums")"
out=$(SHAM_BACKFILL=1 sham_verify) || fail "post-re-record run died: $out"
[[ -z $out ]] || fail "post-re-record run should be quiet, got: $out"

echo "ok: checksum backfill, match, mismatch stop, unshipped skip, verify-only, tracking-schema resolution and comment-fix re-record all behave"
