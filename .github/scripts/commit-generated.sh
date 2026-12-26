#!/usr/bin/env bash
# Commit regenerated architecture files back after a push to main.
#
# Usage: commit-generated.sh <automation-branch> <commit-message> <path>...
#
# The generated files must already be regenerated and verified by the
# caller (drift check after regeneration). This script only commits the
# named paths. It first tries a direct commit on main (Gemini
# recommendation: automatic commit on main instead of breaking main after
# every merge). Branch protection may reject a direct push from
# github-actions[bot]; in that case the same commit is pushed to the
# named automation branch and a pull request with auto-merge is opened,
# so the regeneration still lands without a human and without weakening
# any gate: the pull request must pass the 8 required checks.
set -euo pipefail

branch="${1:?automation branch required}"
message="${2:?commit message required}"
shift 2
[ "$#" -gt 0 ] || { echo "no generated paths given" >&2; exit 2; }

if git diff --quiet -- "$@"; then
  echo "Generated files already match main; nothing to commit."
  exit 0
fi

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add -- "$@"
git commit -m "$message"

# Direct commit on main, rebasing onto the newest main if another merge
# (or the sibling regeneration workflow) landed meanwhile.
for attempt in 1 2 3; do
  if git push origin "HEAD:main"; then
    echo "Regenerated files committed directly on main."
    exit 0
  fi
  echo "Direct push to main rejected (attempt $attempt); rebasing onto origin/main."
  git fetch origin main
  if ! git rebase origin/main; then
    git rebase --abort || true
    break
  fi
done

# Fallback: automation branch + pull request with auto-merge.
echo "Falling back to automation branch $branch with an auto-merge pull request."
git push --force origin "HEAD:refs/heads/$branch"
gh_bin="${GH_BIN:-gh}"
# A closed or merged pull request for this branch (for example
# automation/architecture-diagrams #4424, closed unmerged) must not
# block a fresh fallback pull request: only an OPEN one is reused.
pr_state="$("$gh_bin" pr view "$branch" --json state --jq .state 2>/dev/null || true)"
if [ "$pr_state" != "OPEN" ]; then
  "$gh_bin" pr create --head "$branch" --base main \
    --title "$message" \
    --body "Automatic regeneration after a push to main. Generated files only; the 8 required checks still gate this pull request."
fi
"$gh_bin" pr merge "$branch" --auto --merge
echo "Auto-merge pull request ready for $branch."
