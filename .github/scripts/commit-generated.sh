#!/usr/bin/env bash
# Commit regenerated architecture files back after a push to main.
#
# Usage: commit-generated.sh <automation-branch> <commit-message> <path>...
#
# The generated files must already be regenerated and verified by the
# caller (drift check after regeneration). This script only commits the
# named paths, and it NEVER pushes directly to main: with
# enforce_admins=true on main's branch protection (see
# .github/BRANCH_PROTECTION.md) a direct push is rejected for admins
# and bots alike, so the only landing path is the named automation
# branch plus a pull request with auto-merge. The pull request must
# pass the same 8 required checks as every other carrier; no gate is
# weakened and there is no bypass.
#
# A pull request created or updated with the workflow GITHUB_TOKEN
# does not trigger pull_request workflows (GitHub's anti-recursion
# rule), so the 8 required checks would never report on the bot head
# and auto-merge would wait forever. workflow_dispatch is the
# documented exception, so after opening/updating the pull request
# this script dispatches ci.yml (5 required checks) and security.yml
# (3 required checks) on the automation branch; those runs report the
# exact required contexts on the pull request head commit.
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

# Automation branch + pull request with auto-merge. The branch is
# force-pushed because it carries generated files only and each run
# regenerates them from the newest main.
echo "Pushing automation branch $branch and opening/updating its auto-merge pull request."
git push --force origin "HEAD:refs/heads/$branch"
gh_bin="${GH_BIN:-gh}"
if ! "$gh_bin" pr view "$branch" --json number >/dev/null 2>&1; then
  "$gh_bin" pr create --head "$branch" --base main \
    --title "$message" \
    --body "Automatic regeneration after a push to main. Generated files only; the 8 required checks still gate this pull request."
fi
"$gh_bin" pr merge "$branch" --auto --merge
# Report the 8 required checks on this head (see header): dispatch the
# two workflows that own them on the automation branch.
"$gh_bin" workflow run ci.yml --ref "$branch"
"$gh_bin" workflow run security.yml --ref "$branch"
echo "Auto-merge pull request ready for $branch; required checks dispatched."
