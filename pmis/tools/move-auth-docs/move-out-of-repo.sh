#!/usr/bin/env bash
# HOLD-AUTH-DOCS-LICENSE-MOVE (m109): move the auth ADRs, the db-security
# tests and .review out of the repo. Prepped for the end-of-work review;
# dry run unless MOVE_APPLY=1. Copies to MOVE_TARGET (default ../pmis-private),
# removes from the repo, prints a manifest and the references to fix.
set -eu
REPO_ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
PMIS="$REPO_ROOT/pmis"
TARGET=${MOVE_TARGET:-$(cd "$REPO_ROOT/.." && pwd)/pmis-private}
APPLY=${MOVE_APPLY:-0}

ITEMS="
docs/adr/0002-authentication.md
docs/adr/0003-authorization.md
docs/adr/0012-local-sign-in.md
docs/adr/0014-two-factor-totp.md
tests/db-security
.review
"

echo "mode: $([ "$APPLY" = 1 ] && echo APPLY || echo DRY-RUN)  target: $TARGET"
for item in $ITEMS; do
  src="$PMIS/$item"
  if [ -e "$src" ]; then
    echo "MOVE  $item"
    if [ "$APPLY" = 1 ]; then
      mkdir -p "$TARGET/$(dirname "$item")"
      cp -a "$src" "$TARGET/$item"
      rm -rf "$src"
    fi
  else
    echo "ABSENT $item (nothing to move)"
  fi
done

echo ""
echo "references to update after the move (grep over the repo):"
for pat in 'docs/adr/0002' 'docs/adr/0003' 'docs/adr/0012' 'docs/adr/0014' 'tests/db-security' '\.review'; do
  grep -rl "$pat" "$PMIS/docs" "$PMIS/tools" "$PMIS/apps" 2>/dev/null | sed "s|$PMIS/||" | grep -v 'move-auth-docs' || true
done | sort -u
