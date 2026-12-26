#!/usr/bin/env bash
# Tests for commit-generated.sh against a throwaway bare remote:
#   1. no generated diff -> no commit, exit 0
#   2. generated diff -> commit pushed directly to main
#   3. main push rejected (protection) -> automation branch + PR fallback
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

# 1. No diff.
bash "$script" automation/test "chore: regenerate" docs/generated.md
[ "$(git rev-list --count HEAD)" = "1" ] || { echo "FAIL: no-diff created a commit"; exit 1; }

# 2. Direct commit on main.
echo v2 > docs/generated.md
bash "$script" automation/test "chore: regenerate" docs/generated.md
git fetch -q origin main
[ "$(git show origin/main:docs/generated.md)" = "v2" ] || { echo "FAIL: direct commit not on main"; exit 1; }

# 3. Protection rejects main: a git shim refuses pushes to main only.
mkdir -p "$tmp/bin"
real_git="$(command -v git)"
cat > "$tmp/bin/git" <<SHIM
#!/bin/sh
if [ "\$1" = "push" ]; then
  for arg in "\$@"; do
    if [ "\$arg" = "HEAD:main" ]; then
      echo "protected branch" >&2
      exit 1
    fi
  done
fi
exec "$real_git" "\$@"
SHIM
chmod +x "$tmp/bin/git"
export PATH="$tmp/bin:$PATH"
cat > "$tmp/bin/gh" <<'GH'
#!/bin/sh
echo "$@" >> "$GH_LOG"
# A closed pull request already exists for the branch (the
# automation/architecture-diagrams #4424 shape): pr view reports
# CLOSED, and a fresh fallback pull request must still be created.
case "$1 $2" in
  "pr view") echo "CLOSED" ;;
  *) exit 0 ;;
esac
GH
chmod +x "$tmp/bin/gh"
export GH_BIN="$tmp/bin/gh" GH_LOG="$tmp/gh.log"
echo v3 > docs/generated.md
bash "$script" automation/test "chore: regenerate" docs/generated.md
git fetch -q origin automation/test
[ "$(git show origin/automation/test:docs/generated.md)" = "v3" ] || { echo "FAIL: fallback branch missing commit"; exit 1; }
grep -q "pr create" "$tmp/gh.log" || { echo "FAIL: fallback PR not created"; exit 1; }
grep -q "pr merge automation/test --auto --merge" "$tmp/gh.log" || { echo "FAIL: auto-merge not enabled"; exit 1; }

echo "commit-generated tests passed: no-diff, direct main commit, protection fallback PR."
