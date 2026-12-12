#!/usr/bin/env bash
# Tests for check-mirror-names.sh on a synthetic tree.
# Run from the repository root:  bash pmis/tools/checks/check-mirror-names.test.sh
set -uo pipefail
script="$(cd "$(dirname "$0")" && pwd)/check-mirror-names.sh"
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
mkdir -p "$root/pmis/db/sql" "$root/pmis/contracts" \
  "$root/pmis/apps/api/prisma/migrations/0623_stage_times" \
  "$root/pmis/apps/api/prisma/migrations/0776_prefill_from_last"
printf 'select 1;\n' > "$root/pmis/apps/api/prisma/migrations/0623_stage_times/migration.sql"
printf 'select 2;\n' > "$root/pmis/apps/api/prisma/migrations/0776_prefill_from_last/migration.sql"
cp "$root/pmis/apps/api/prisma/migrations/0623_stage_times/migration.sql" "$root/pmis/db/sql/623_stage_times.sql"
cp "$root/pmis/apps/api/prisma/migrations/0776_prefill_from_last/migration.sql" "$root/pmis/db/sql/776_prefill_from_last.sql"
printf 'revoke all;\n' > "$root/pmis/db/sql/app_grants.sql"
printf 'mirror `db/sql/623_stage_times.sql` and `db/sql/776_prefill_from_last.sql`\n' \
  > "$root/pmis/contracts/openapi.yaml"

fail=0
expect() { # expect <pass|fail> <label> <file...>
  local want="$1" label="$2"; shift 2
  if bash "$script" --root "$root" "$@" >"$root/out" 2>&1; then got=pass; else got=fail; fi
  if [ "$got" = "$want" ]; then echo "ok: $label"; else
    echo "FAIL: $label (wanted $want, got $got)"; cat "$root/out"; fail=1
  fi
}

expect pass "mirror carrying its migration number" pmis/db/sql/623_stage_times.sql
expect pass "app_grants.sql is not a mirror" pmis/db/sql/app_grants.sql
expect pass "migration with its mirror" pmis/apps/api/prisma/migrations/0776_prefill_from_last/migration.sql
expect pass "unrelated file" pmis/contracts/openapi.yaml

cp "$root/pmis/db/sql/623_stage_times.sql" "$root/pmis/db/sql/622_stage_times.sql"
expect fail "mirror one number below its migration" pmis/db/sql/622_stage_times.sql
grep -q 'rename it to pmis/db/sql/623_stage_times.sql' "$root/out" \
  && echo "ok: failure names the expected file" \
  || { echo "FAIL: failure does not name the expected file"; cat "$root/out"; fail=1; }
rm "$root/pmis/db/sql/622_stage_times.sql"

printf 'mirror `db/sql/622_stage_times.sql`\n' > "$root/pmis/contracts/openapi.yaml"
expect fail "stale openapi citation after a rename" pmis/db/sql/623_stage_times.sql pmis/contracts/openapi.yaml
printf 'mirror `db/sql/623_stage_times.sql`\n' > "$root/pmis/contracts/openapi.yaml"

printf 'select 3;\n' > "$root/pmis/db/sql/999_no_such_migration.sql"
expect fail "mirror with no migration" pmis/db/sql/999_no_such_migration.sql

printf 'select 9;\n' > "$root/pmis/db/sql/776_prefill_from_last.sql"
expect fail "mirror differing byte for byte" pmis/db/sql/776_prefill_from_last.sql
cp "$root/pmis/apps/api/prisma/migrations/0776_prefill_from_last/migration.sql" \
   "$root/pmis/db/sql/776_prefill_from_last.sql"

rm "$root/pmis/db/sql/776_prefill_from_last.sql"
expect fail "migration whose mirror is missing" pmis/apps/api/prisma/migrations/0776_prefill_from_last/migration.sql
expect fail "deleted mirror with no replacement" pmis/db/sql/776_prefill_from_last.sql
cp "$root/pmis/apps/api/prisma/migrations/0776_prefill_from_last/migration.sql" \
   "$root/pmis/db/sql/776_prefill_from_last.sql"
expect pass "deleted old name after a rename" pmis/db/sql/775_prefill_from_last.sql pmis/db/sql/776_prefill_from_last.sql

# --base mode: the changed-file list and added openapi citations come from git.
if command -v git >/dev/null; then
  git -C "$root" init -q
  git -C "$root" -c user.email=t@t -c user.name=t add -A
  git -C "$root" -c user.email=t@t -c user.name=t commit -qm base
  printf 'mirror `db/sql/1234_missing.sql`\n' >> "$root/pmis/contracts/openapi.yaml"
  git -C "$root" -c user.email=t@t -c user.name=t commit -qam cite-missing
  if bash "$script" --root "$root" --base 'HEAD^1' >"$root/out" 2>&1; then
    echo "FAIL: added citation to a missing mirror passed"; cat "$root/out"; fail=1
  else echo "ok: added citation to a missing mirror"; fi
fi

[ "$fail" -eq 0 ] && echo "check-mirror-names tests ok"
exit "$fail"
