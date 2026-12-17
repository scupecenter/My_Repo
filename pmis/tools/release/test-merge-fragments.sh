#!/usr/bin/env bash
# Test for merge-fragments.py: builds a throwaway pmis tree, proves
# --check accepts well-formed fragments and rejects a bad name, an empty
# fragment, a duplicate contract version and a duplicate handover row,
# then proves --apply merges all three families into their targets and
# deletes the merged fragments. Run from pmis/:
#   bash tools/release/test-merge-fragments.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tool="$here/merge-fragments.py"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
root="$work/pmis"
mkdir -p "$root/docs/changelog-fragments" \
  "$root/docs/contract-history-fragments" \
  "$root/docs/handover-fragments" \
  "$root/contracts"

cat > "$root/CHANGELOG.md" <<'EOF'
# Changelog

Newest first.

## 2026-12-01: existing entry
- already here
EOF
cat > "$root/contracts/openapi.yaml" <<'EOF'
openapi: 3.1.0
info:
  title: Test
  version: 0.15.100
  description: |
    - 0.15.100 (2026-12-01): existing history line.
paths: {}
EOF
cat > "$root/HANDOVER.md" <<'EOF'
# Handover

| Area | Path | State |
|---|---|---|
| Existing area | `src/existing` | done |
EOF
printf '%s\n' '- a waiting changelog entry' \
  > "$root/docs/changelog-fragments/2026-12-02-waiting-entry.md"
printf '%s\n' '- 0.15.200 (2026-12-02, migration 200): waiting history line.' \
  > "$root/docs/contract-history-fragments/2026-12-02-waiting-history.md"
printf '%s\n' '| Waiting area | `src/waiting` | ready |' \
  > "$root/docs/handover-fragments/2026-12-02-waiting-row.md"

expect_fail() {
  local label="$1"
  if python3 "$tool" --check --root "$root" >"$work/out" 2>&1; then
    echo "FAIL: $label was accepted" >&2
    cat "$work/out" >&2
    exit 1
  fi
  echo "ok: $label rejected"
}

python3 "$tool" --check --root "$root" >/dev/null
echo "ok: well-formed fragments accepted"

printf '%s\n' '- bad name' > "$root/docs/changelog-fragments/no-date.md"
expect_fail "fragment without a date name"
rm "$root/docs/changelog-fragments/no-date.md"

: > "$root/docs/changelog-fragments/2026-12-03-empty.md"
expect_fail "empty fragment"
rm "$root/docs/changelog-fragments/2026-12-03-empty.md"

printf '%s\n' '- 0.15.100 (2026-12-03): duplicate version.' \
  > "$root/docs/contract-history-fragments/2026-12-03-duplicate.md"
expect_fail "contract version already in the history"
rm "$root/docs/contract-history-fragments/2026-12-03-duplicate.md"

printf '%s\n' '| Existing area | `src/other` | ready |' \
  > "$root/docs/handover-fragments/2026-12-03-duplicate.md"
expect_fail "handover row already in HANDOVER.md"
rm "$root/docs/handover-fragments/2026-12-03-duplicate.md"

python3 "$tool" --apply --root "$root" >/dev/null
grep -q 'a waiting changelog entry' "$root/CHANGELOG.md"
grep -q '^    - 0\.15\.200 ' "$root/contracts/openapi.yaml"
grep -q '^| Waiting area |' "$root/HANDOVER.md"
# Newest first: merged lines sit above the pre-existing ones.
awk '/waiting changelog entry/{w=NR} /existing entry/{e=NR} END{exit !(w<e)}' \
  "$root/CHANGELOG.md"
awk '/0\.15\.200/{w=NR} /0\.15\.100/{e=NR} END{exit !(w<e)}' \
  "$root/contracts/openapi.yaml"
awk '/Waiting area/{w=NR} /Existing area/{e=NR} END{exit !(w<e)}' \
  "$root/HANDOVER.md"
test -z "$(find "$root/docs" -name '*.md' -print -quit)"
python3 "$tool" --check --root "$root" >/dev/null
echo "ok: --apply merged all three families and deleted the fragments"
echo "merge-fragments test passed"
