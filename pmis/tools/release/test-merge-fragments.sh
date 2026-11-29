#!/usr/bin/env bash
# Test of merge-fragments.py in a temporary project folder.
set -euo pipefail
S="$(cd "$(dirname "$0")" && pwd)/merge-fragments.py"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
export PMIS_ROOT="$T"; mkdir -p "$T/contracts/history.d" "$T/handover.d"
printf 'info:\n  description: |\n    ## Versions\n    - 0.15.5 (2026-11-01): old\n    ## Changes\n' > "$T/contracts/openapi.yaml"
printf '# H\n\n## 2. What exists\n\n| Area | Path | State |\n|---|---|---|\n| Old | `x` | ok |\n\n## 3. Run\n' > "$T/HANDOVER.md"
echo '0.15.7 (2026-11-02): seven' > "$T/contracts/history.d/a.md"
echo '0.15.9 (2026-11-03): nine' > "$T/contracts/history.d/b.md"
echo '| New | `y` | built |' > "$T/handover.d/a.md"
python3 "$S" --check
echo 'not a row' > "$T/handover.d/bad.md"
if python3 "$S" --check >/dev/null 2>&1; then echo "FAIL: bad row accepted"; exit 1; fi
rm "$T/handover.d/bad.md"
echo '0.15.9 (2026-11-04): again' > "$T/contracts/history.d/c.md"
if python3 "$S" --check >/dev/null 2>&1; then echo "FAIL: duplicate version accepted"; exit 1; fi
rm "$T/contracts/history.d/c.md"
python3 "$S" --apply
v=$(grep -n '^    - 0' "$T/contracts/openapi.yaml" | cut -d: -f2 | cut -c7-12 | tr '\n' ' ')
[ "$v" = "0.15.9 0.15.7 0.15.5 " ] || { echo "FAIL: order is $v"; exit 1; }
grep -n '^| ' "$T/HANDOVER.md" | tail -2 | grep -q 'New'
[ -z "$(ls -A "$T/contracts/history.d")$(ls -A "$T/handover.d")" ]
grep -q '^## 3. Run' "$T/HANDOVER.md"
echo "merge-fragments: ok"
