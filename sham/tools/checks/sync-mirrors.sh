#!/usr/bin/env bash
# Generate the sham/db/sql mirrors from the Prisma migrations (C4-20261215-20).
# Mirror rule (decision of 2026-11-30): a migration numbered FIRST_STRICT or
# higher that carries SQL has a mirror in sham/db/sql with the SAME number and
# the same name, byte for byte identical. Older migrations keep their numbers
# and are never touched here. This script writes only missing or differing
# mirrors; it never deletes a file. Verify afterwards with check-mirrors.sh
# (already a CI gate). Run from the repository root:
#   bash sham/tools/checks/sync-mirrors.sh
set -euo pipefail
FIRST_STRICT=1291
written=0
checked=0
for dir in sham/apps/api/prisma/migrations/[0-9]*/; do
  name=$(basename "$dir")
  num=$((10#${name%%_*}))
  [ "$num" -ge "$FIRST_STRICT" ] || continue
  [ -f "$dir/migration.sql" ] || continue
  checked=$((checked + 1))
  mirror="sham/db/sql/${num}_${name#*_}.sql"
  if [ ! -f "$mirror" ] || ! cmp -s "$dir/migration.sql" "$mirror"; then
    cp "$dir/migration.sql" "$mirror"
    echo "mirror written: $mirror (from $name)"
    written=$((written + 1))
  fi
done
echo "mirrors synced: $written written, $checked strict migrations checked"
