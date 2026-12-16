#!/usr/bin/env bash
# Mirror rule check (decision of 2026-11-30): a migration numbered FIRST_STRICT or higher that carries SQL has a mirror in pmis/db/sql with the SAME number
# and the same name, byte for byte identical. Older migrations keep their numbers (the first 1290 are not checked).
# Run from the repository root:  bash pmis/tools/checks/check-mirrors.sh
# A migration directory whose name is not "<number>_<name>" is a failure with a plain message, never a shell
# arithmetic error that is printed while the check still reports "mirrors ok" and exits 0 (isolated-test warning,
# 2026-12-06: a malformed directory name reached $((10#...)) and was silently skipped).
set -euo pipefail
FIRST_STRICT=1291
MIGRATIONS=pmis/apps/api/prisma/migrations
MIRRORS=pmis/db/sql
fail=0
if [ ! -d "$MIGRATIONS" ] || [ ! -d "$MIRRORS" ]; then
  echo "mirror check: run from the repository root ($MIGRATIONS and $MIRRORS must exist)"
  exit 1
fi
shopt -s nullglob
seen=" "
for dir in "$MIGRATIONS"/*/; do
  name=$(basename "$dir")
  if ! [[ "$name" =~ ^([0-9]+)_(.+)$ ]]; then
    echo "malformed migration directory: $name (expected <number>_<name>)"
    fail=1
    continue
  fi
  num=$((10#${BASH_REMATCH[1]}))
  rest=${BASH_REMATCH[2]}
  [ "$num" -ge "$FIRST_STRICT" ] || continue
  [ -f "$dir/migration.sql" ] || continue
  mirror="$MIRRORS/${num}_${rest}.sql"
  seen="$seen$mirror "
  if [ ! -f "$mirror" ]; then echo "missing mirror: $mirror (for $name)"; fail=1; continue; fi
  if ! cmp -s "$dir/migration.sql" "$mirror"; then echo "mirror differs: $mirror vs $dir/migration.sql"; fail=1; fi
done
# A mirror at or above FIRST_STRICT with no migration behind it is drift in the other direction.
for mirror in "$MIRRORS"/[0-9]*.sql; do
  base=$(basename "$mirror")
  if ! [[ "$base" =~ ^([0-9]+)_(.+)\.sql$ ]]; then
    echo "malformed mirror file: $base (expected <number>_<name>.sql)"
    fail=1
    continue
  fi
  num=$((10#${BASH_REMATCH[1]}))
  [ "$num" -ge "$FIRST_STRICT" ] || continue
  case "$seen" in
    *" $mirror "*) ;;
    *) echo "orphan mirror: $mirror (no migration $num carries SQL)"; fail=1 ;;
  esac
done
[ "$fail" -eq 0 ] && echo "mirrors ok"
exit "$fail"
