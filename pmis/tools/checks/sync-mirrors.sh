#!/usr/bin/env bash
# Generate the pmis/db/sql mirrors from the Prisma migrations (C4-20261215-20).
# Mirror rule (decision of 2026-11-30): a migration numbered FIRST_STRICT or
# higher that carries SQL has a mirror in pmis/db/sql with the SAME number and
# the same name, byte for byte identical. Older migrations keep their numbers
# and are never touched here. This script writes missing or differing mirrors
# and prunes orphan mirrors (numbered FIRST_STRICT or higher with no migration
# of the same number and name): the mirror is generated, never a second
# hand-kept source (architecture item 15). Verify afterwards with check-mirrors.sh
# (already a CI gate). Run from the repository root:
#   bash pmis/tools/checks/sync-mirrors.sh
set -euo pipefail
FIRST_STRICT=1291
written=0
checked=0
for dir in pmis/apps/api/prisma/migrations/[0-9]*/; do
  name=$(basename "$dir")
  num=$((10#${name%%_*}))
  [ "$num" -ge "$FIRST_STRICT" ] || continue
  [ -f "$dir/migration.sql" ] || continue
  checked=$((checked + 1))
  mirror="pmis/db/sql/${num}_${name#*_}.sql"
  if [ ! -f "$mirror" ] || ! cmp -s "$dir/migration.sql" "$mirror"; then
    cp "$dir/migration.sql" "$mirror"
    echo "mirror written: $mirror (from $name)"
    written=$((written + 1))
  fi
done
pruned=0
for mirror in pmis/db/sql/[0-9]*.sql; do
  base=$(basename "$mirror" .sql)
  num=$((10#${base%%_*}))
  [ "$num" -ge "$FIRST_STRICT" ] || continue
  if [ ! -f "pmis/apps/api/prisma/migrations/${base}/migration.sql" ]; then
    rm "$mirror"
    echo "orphan mirror pruned: $mirror (no migration ${base})"
    pruned=$((pruned + 1))
  fi
done
echo "mirrors synced: $written written, $pruned orphan(s) pruned, $checked strict migrations checked"
