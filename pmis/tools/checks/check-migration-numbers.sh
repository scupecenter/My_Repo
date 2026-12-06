#!/usr/bin/env bash
# Migration collision check (U18-6): no two migrations share a number, and every number is a plain integer prefix.
# Prisma applies migrations in name order, so two migrations with the same number apply in an order nobody chose, and a function patched by anchor can
# silently lose the patch of the other. Run from the repository root:  bash pmis/tools/checks/check-migration-numbers.sh
# Optional: pass `origin/<branch>` refs to also compare the migrations a branch adds against this tree:  check-migration-numbers.sh origin/feat/x
set -euo pipefail
fail=0
dups=$(ls pmis/apps/api/prisma/migrations | grep -E '^[0-9]+_' | sed 's/_.*//' | sed 's/^0*\([0-9]\)/\1/' | sort | uniq -d || true)
if [ -n "$dups" ]; then for n in $dups; do echo "duplicate migration number: $n"; ls pmis/apps/api/prisma/migrations | grep -E "^0*${n}_" | sed 's/^/  /'; done; fail=1; fi
bad=$(ls pmis/apps/api/prisma/migrations | grep -vE '^([0-9]+_[a-z0-9_]+|migration_lock\.toml)$' || true)
if [ -n "$bad" ]; then echo "unexpected entries in the migrations folder:"; echo "$bad" | sed 's/^/  /'; fail=1; fi
for ref in "$@"; do
  for added in $(git diff --name-only --diff-filter=A "HEAD...$ref" -- pmis/apps/api/prisma/migrations | grep 'migration.sql$' | cut -d/ -f5); do
    n=$(echo "${added%%_*}" | sed 's/^0*\([0-9]\)/\1/')
    if ls pmis/apps/api/prisma/migrations | grep -E "^0*${n}_" | grep -qv "^${added}$"; then echo "$ref adds $added, the number $n is already taken here"; fail=1; fi
  done
done
[ "$fail" -eq 0 ] && echo "migration numbers: ok"
exit "$fail"
