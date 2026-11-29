#!/usr/bin/env bash
# Test of release-notes.sh in a temporary project folder.
set -euo pipefail
S="$(cd "$(dirname "$0")" && pwd)/release-notes.sh"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
export PMIS_ROOT="$T"; mkdir -p "$T/changelog.d"
printf '# Workspace\n\nintro\n\n## 2026-11-27 (old)\nold entry\n' > "$T/CHANGELOG.md"; echo 0.1.0 > "$T/VERSION"
printf 'kind: إضافة\ntitle: ميزة أولى\n- سطر أ\n' > "$T/changelog.d/1.md"
printf 'kind: أمان\ntitle: إصلاح\n- سطر ب\n' > "$T/changelog.d/2.md"
printf '# frag docs\n' > "$T/changelog.d/README.md"
bash "$S" --check
out=$(bash "$S" --version 0.2.0)
echo "$out" | grep -q '(v0.2.0)' && echo "$out" | grep -q 'ميزة أولى' && echo "$out" | grep -q 'سطر ب'
printf 'kind: nonsense\ntitle: x\n- y\n' > "$T/changelog.d/bad.md"
if bash "$S" --check 2>/dev/null; then echo "FAIL: bad fragment accepted"; exit 1; fi
rm "$T/changelog.d/bad.md"
bash "$S" --version 0.2.0 --apply
[ "$(cat "$T/VERSION")" = 0.2.0 ] && [ -f "$T/docs/releases/0.2.0.md" ]
[ ! -f "$T/changelog.d/1.md" ] && [ -f "$T/changelog.d/README.md" ]
first=$(grep -n '^## ' "$T/CHANGELOG.md" | head -1)
echo "$first" | grep -q 'v0.2.0'
grep -q '^## 2026-11-27 (old)' "$T/CHANGELOG.md"
if bash "$S" --version 0.2.1 2>/dev/null; then echo "FAIL: empty release accepted"; exit 1; fi
echo "release-notes: ok"
