#!/usr/bin/env bash
# Mirror rule check (decision of 2026-11-30): a migration numbered FIRST_STRICT or higher that carries SQL has a mirror in pmis/db/sql with the SAME number
# and the same name, byte for byte identical. Older migrations keep their numbers (the first 1290 are not checked).
# Run from the repository root:  bash pmis/tools/checks/check-mirrors.sh
# Generate or repair mirrors first with:  bash pmis/tools/checks/sync-mirrors.sh
set -euo pipefail
FIRST_STRICT=1291
fail=0
for dir in pmis/apps/api/prisma/migrations/[0-9]*/; do
  name=$(basename "$dir")
  num=$((10#${name%%_*}))
  [ "$num" -ge "$FIRST_STRICT" ] || continue
  [ -f "$dir/migration.sql" ] || continue
  mirror="pmis/db/sql/${num}_${name#*_}.sql"
  if [ ! -f "$mirror" ]; then echo "missing mirror: $mirror (for $name)"; fail=1; continue; fi
  if ! cmp -s "$dir/migration.sql" "$mirror"; then echo "mirror differs: $mirror vs $dir/migration.sql"; fail=1; fi
done
[ "$fail" -eq 0 ] && echo "mirrors ok"
exit "$fail"
