#!/usr/bin/env bash
# A migration that is on the base branch may be applied on a customer server, and the installer compares its SHA-256 on
# every run: any edit, even of a comment, stops the update there. This gate fails a change that edits, removes or renames
# a migration.sql that exists at BASE. The one exception is an exact old/new pair in sham_known_comment_fix
# (tools/install/migration-checksums.sh), which is for comment lines only.
# Run from the repository root:   bash pmis/tools/checks/check-applied-migrations.sh BASE [HEAD]
set -euo pipefail
base=${1:?usage: check-applied-migrations.sh BASE [HEAD]}; head=${2:-HEAD}
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
dir=pmis/apps/api/prisma/migrations
# shellcheck source=../install/migration-checksums.sh
. "$here/../install/migration-checksums.sh"
from=$(git merge-base "$base" "$head")
fail=0
changed=$(git diff --no-renames --diff-filter=MD --name-only "$from" "$head" -- "$dir/*/migration.sql")
while IFS= read -r f; do
  [[ -n $f ]] || continue
  name=$(basename "$(dirname "$f")")
  if ! git cat-file -e "$head:$f" 2>/dev/null; then
    echo "applied migration check: $name was removed or renamed" >&2; fail=1; continue
  fi
  old=$(git show "$from:$f" | sha256sum | cut -d' ' -f1); new=$(git show "$head:$f" | sha256sum | cut -d' ' -f1)
  if sham_known_comment_fix "$name" "$old" "$new" && cmp -s <(git show "$from:$f" | grep -v '^--') <(git show "$head:$f" | grep -v '^--'); then
    echo "applied migration check: $name differs in comments only and its checksum pair is listed"
  else
    echo "applied migration check: $name was edited. Installed systems would refuse the next update; write a new migration instead." >&2; fail=1
  fi
done <<<"$changed"
(( fail == 0 )) || exit 1
echo "ok: no applied migration was changed"
