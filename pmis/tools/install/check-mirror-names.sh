#!/usr/bin/env bash
# db/sql mirrors added by a change must match their migration number exactly:
# a new db/sql/<num>_<name>.sql requires apps/api/prisma/migrations/<num>_<name>/
# (numbers compare as integers; folders are zero-padded, mirrors are not).
# Only files added relative to the base ref are checked. Usage:
#   check-mirror-names.sh <base-ref>
set -euo pipefail
cd "$(dirname "$0")/../.."
base="${1:?usage: check-mirror-names.sh <base-ref>}"
mb=$(git merge-base "$base" HEAD)
fail=0
for f in $(git diff --name-only --diff-filter=A "$mb"...HEAD -- db/sql/); do
  bn=$(basename "$f" .sql)
  case "$bn" in [0-9]*_*) ;; *) continue ;; esac
  num=$((10#${bn%%_*}))
  want=${bn#*_}
  found=0
  for d in apps/api/prisma/migrations/*/; do
    b=$(basename "$d")
    [ $((10#${b%%_*})) -eq "$num" ] && [ "${b#*_}" = "$want" ] && found=1 && break
  done
  if [ "$found" = 0 ]; then
    echo "added SQL mirror does not match its migration number: $f" >&2
    fail=1
  fi
done
exit $fail
