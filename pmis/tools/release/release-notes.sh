#!/usr/bin/env bash
# Builds release notes from changelog.d/*.md fragments.
#   release-notes.sh --check                      validate every fragment
#   release-notes.sh --version X.Y.Z              print the notes
#   release-notes.sh --version X.Y.Z --apply      write CHANGELOG.md, docs/releases/X.Y.Z.md, VERSION and remove the fragments
# PMIS_ROOT overrides the project folder (used by the test).
set -euo pipefail
ROOT="${PMIS_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
FR="$ROOT/changelog.d"
KINDS="قرارات إضافة تعديل أمان مفتوح"
mode=print; ver=""
while [ $# -gt 0 ]; do
  case "$1" in
    --check) mode=check ;;
    --apply) mode=apply ;;
    --version) shift; ver="${1:-}" ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done
files=$(find "$FR" -maxdepth 1 -name '*.md' ! -name README.md | sort)

check_one() {
  local f="$1" kind title
  kind=$(sed -n '1s/^kind: *//p' "$f"); title=$(sed -n '2s/^title: *//p' "$f")
  [ -n "$kind" ] && [[ " $KINDS " == *" $kind "* ]] || { echo "$f: line 1 must be 'kind: <$KINDS>'" >&2; return 1; }
  [ -n "$title" ] || { echo "$f: line 2 must be 'title: <text>'" >&2; return 1; }
  sed -n '3,$p' "$f" | grep -q '^- ' || { echo "$f: needs at least one '- ' line" >&2; return 1; }
}

bad=0
for f in $files; do check_one "$f" || bad=1; done
[ "$bad" = 0 ] || exit 1
if [ "$mode" = check ]; then echo "changelog fragments: ok ($(echo "$files" | grep -c . || true))"; exit 0; fi

[[ "$ver" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "--version X.Y.Z is required" >&2; exit 2; }
[ -n "$files" ] || { echo "no fragments to release" >&2; exit 1; }
date_s=$(date +%F)
notes=$(mktemp); trap 'rm -f "$notes"' EXIT
{
  echo "## $date_s (v$ver)"
  for k in $KINDS; do
    sel=""
    for f in $files; do [ "$(sed -n '1s/^kind: *//p' "$f")" = "$k" ] && sel="$sel $f"; done
    [ -n "$sel" ] || continue
    echo "**$k**"
    for f in $sel; do echo "- $(sed -n '2s/^title: *//p' "$f")"; sed -n '3,$p' "$f" | grep '^- ' | sed 's/^- /  - /'; done
  done
  echo
} > "$notes"
if [ "$mode" = print ]; then cat "$notes"; exit 0; fi

mkdir -p "$ROOT/docs/releases"
cp "$notes" "$ROOT/docs/releases/$ver.md"
python3 - "$ROOT/CHANGELOG.md" "$notes" <<'PY'
import sys
p, n = sys.argv[1], open(sys.argv[2], encoding='utf-8').read()
s = open(p, encoding='utf-8').read()
i = s.find('\n## ')
s = s[:i + 1] + n + s[i + 1:] if i >= 0 else s + '\n' + n
open(p, 'w', encoding='utf-8').write(s)
PY
printf '%s\n' "$ver" > "$ROOT/VERSION"
for f in $files; do rm -f "$f"; done
echo "released v$ver: $(echo "$files" | grep -c .) fragments"
