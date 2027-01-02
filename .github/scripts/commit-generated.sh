#!/usr/bin/env bash
# Commit regenerated files directly back to main after a push to main.
#
# Usage: commit-generated.sh <commit-message> <path>...
#
# The generated files must already be regenerated and verified by the caller.
# This script commits only the named paths, only when they differ, and pushes
# directly to main. It never opens a pull request and never weakens branch
# protection or required checks: if protection rejects the direct push, the
# run fails visibly for the merge owner instead of creating another carrier.
set -euo pipefail

message="${1:?commit message required}"
shift
[ "$#" -gt 0 ] || { echo "no generated paths given" >&2; exit 2; }

case "$message" in
  *"[skip ci]"*) ;;
  *) message="$message [skip ci]" ;;
esac

if git diff --quiet -- "$@"; then
  echo "Generated files already match main; nothing to commit."
  exit 0
fi

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add -- "$@"
git commit -m "$message"

# Direct commit on main, rebasing onto the newest main if another merge
# landed meanwhile. A rebase conflict or a protection rejection is a visible
# failure, never a fallback pull request.
for attempt in 1 2 3; do
  if git push origin "HEAD:main"; then
    echo "Regenerated files committed directly on main."
    exit 0
  fi
  echo "Direct push to main rejected (attempt $attempt); rebasing onto origin/main."
  git fetch origin main
  if ! git rebase origin/main; then
    git rebase --abort || true
    echo "Generated files conflict with the newest main; not opening a pull request." >&2
    exit 1
  fi
done

echo "Direct push to main was rejected after 3 attempts; branch protection and required checks were not changed." >&2
exit 1
