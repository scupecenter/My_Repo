#!/usr/bin/env bash
# Tests for commit-generated.sh against a throwaway bare remote:
#   1. no generated diff -> no commit, exit 0
#   2. generated diff -> automation branch + PR + auto-merge + the two
#      required-check workflows dispatched; main is never pushed to
#      directly (enforce_admins=true rejects direct pushes for admins
#      and bots alike, so there is no direct-push path to test)
#   3. pull request already open -> no second PR, checks re-dispatched
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
script="$here/commit-generated.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

git init -q --bare "$tmp/remote.git"
git init -q -b main "$tmp/work"
cd "$tmp/work"
git config user.name test
git config user.email test@example.com
git remote add origin "$tmp/remote.git"
mkdir -p docs
echo v1 > docs/generated.md
git add . && git commit -qm init && git push -q origin main
main_sha="$(git rev-parse HEAD)"

# gh shim: pr view fails until a PR has been created (flag file);
# every invocation is logged.
mkdir -p "$tmp/bin"
cat > "$tmp/bin/gh" <<'GH'
#!/bin/sh
echo "$@" >> "$GH_LOG"
case "$1 $2" in
  "pr view") [ -f "$GH_PR_FLAG" ] ;;
  "pr create") touch "$GH_PR_FLAG" ;;
  *) exit 0 ;;
esac
GH
chmod +x "$tmp/bin/gh"
export GH_BIN="$tmp/bin/gh" GH_LOG="$tmp/gh.log" GH_PR_FLAG="$tmp/pr-open"
: > "$GH_LOG"

# 1. No diff.
bash "$script" automation/test "chore: regenerate" docs/generated.md
[ "$(git rev-list --count HEAD)" = "1" ] || { echo "FAIL: no-diff created a commit"; exit 1; }
[ ! -s "$GH_LOG" ] || { echo "FAIL: no-diff touched gh"; exit 1; }

# 2. Generated diff lands on the automation branch only.
echo v2 > docs/generated.md
bash "$script" automation/test "chore: regenerate" docs/generated.md
git fetch -q origin main automation/test
[ "$(git rev-parse origin/main)" = "$main_sha" ] || { echo "FAIL: main was pushed to directly"; exit 1; }
[ "$(git show origin/automation/test:docs/generated.md)" = "v2" ] || { echo "FAIL: automation branch missing commit"; exit 1; }
grep -q "pr create --head automation/test --base main" "$GH_LOG" || { echo "FAIL: PR not created"; exit 1; }
grep -q "pr merge automation/test --auto --merge" "$GH_LOG" || { echo "FAIL: auto-merge not enabled"; exit 1; }
grep -q "workflow run ci.yml --ref automation/test" "$GH_LOG" || { echo "FAIL: ci.yml not dispatched"; exit 1; }
grep -q "workflow run security.yml --ref automation/test" "$GH_LOG" || { echo "FAIL: security.yml not dispatched"; exit 1; }

# 3. Next regeneration while the PR is still open: no second PR, the
# branch is updated and the required checks are dispatched again.
: > "$GH_LOG"
git checkout -q -b regen2 "$main_sha"
echo v3 > docs/generated.md
bash "$script" automation/test "chore: regenerate" docs/generated.md
git fetch -q origin automation/test
[ "$(git show origin/automation/test:docs/generated.md)" = "v3" ] || { echo "FAIL: automation branch not updated"; exit 1; }
if grep -q "pr create" "$GH_LOG"; then echo "FAIL: second PR created"; exit 1; fi
grep -q "workflow run ci.yml --ref automation/test" "$GH_LOG" || { echo "FAIL: ci.yml not re-dispatched"; exit 1; }
grep -q "workflow run security.yml --ref automation/test" "$GH_LOG" || { echo "FAIL: security.yml not re-dispatched"; exit 1; }

echo "commit-generated tests passed: no-diff, PR-only landing with dispatched required checks, open-PR update."
