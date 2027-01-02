#!/usr/bin/env bash
# Tests for commit-generated.sh against a throwaway bare remote:
#   1. no generated diff -> no commit, exit 0
#   2. generated diff -> commit pushed directly to main with [skip ci]
#   3. main push rejected -> visible failure, no fallback branch or PR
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
bash "$script" "chore: regenerate" docs/generated.md
[ "$(git rev-list --count HEAD)" = "1" ] || { echo "FAIL: no-diff created a commit"; exit 1; }

# 2. Direct commit on main, with [skip ci] added by the script.
echo v2 > docs/generated.md
bash "$script" "chore: regenerate" docs/generated.md
git fetch -q origin main
[ "$(git show origin/main:docs/generated.md)" = "v2" ] || { echo "FAIL: direct commit not on main"; exit 1; }
git log -1 --format=%s origin/main | grep -q '\[skip ci\]' || { echo "FAIL: [skip ci] missing"; exit 1; }

# 3. Protection rejects main: a git shim refuses pushes to main only. The
# script must fail visibly and must not create a fallback branch.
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
echo v3 > docs/generated.md
if bash "$script" "chore: regenerate" docs/generated.md; then
  echo "FAIL: rejected direct push unexpectedly succeeded"
  exit 1
fi
if git ls-remote --exit-code origin 'refs/heads/automation/*' >/dev/null 2>&1; then
  echo "FAIL: fallback branch was created"
  exit 1
fi

echo "commit-generated tests passed: no-diff, direct main commit, protection rejection fails without fallback."
