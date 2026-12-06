#!/usr/bin/env bash
# Edge cases of release-notes.sh, in a temporary project folder. Complements test-release-notes.sh.
set -euo pipefail
S="$(cd "$(dirname "$0")" && pwd)/release-notes.sh"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
export PMIS_ROOT="$T"; mkdir -p "$T/changelog.d"
fail() { echo "FAIL: $1" >&2; exit 1; }
refuses() { if bash "$S" "${@:2}" 2>/dev/null; then fail "$1"; fi; }
# a fragment without a title, or without any '- ' line, is refused
printf 'kind: إضافة\n- سطر\n' > "$T/changelog.d/a.md"; refuses "missing title accepted" --check
printf 'kind: إضافة\ntitle: عنوان\nنص بلا شرطة\n' > "$T/changelog.d/a.md"; refuses "fragment without bullet accepted" --check
printf 'title: عنوان\n- سطر\n' > "$T/changelog.d/a.md"; refuses "missing kind accepted" --check
# an empty folder passes --check but cannot be released
rm "$T/changelog.d/a.md"; bash "$S" --check >/dev/null; refuses "release without fragments accepted" --version 1.0.0
# --apply on a CHANGELOG with no section yet appends the section; the intro stays first
printf '# Workspace\n\nintro only\n' > "$T/CHANGELOG.md"; echo 0.0.1 > "$T/VERSION"
printf 'kind: تعديل\ntitle: تغيير\n- سطر\n' > "$T/changelog.d/b.md"
bash "$S" --version 1.0.0 --apply >/dev/null
[ "$(head -1 "$T/CHANGELOG.md")" = "# Workspace" ] || fail "intro moved"
grep -q '^## .*(v1.0.0)' "$T/CHANGELOG.md" || fail "section not written"
[ "$(cat "$T/VERSION")" = 1.0.0 ] || fail "VERSION not written"
# the fragments are consumed: a second release has nothing to publish and leaves CHANGELOG as it was
before=$(cat "$T/CHANGELOG.md"); refuses "second release accepted" --version 1.0.1
[ "$(cat "$T/CHANGELOG.md")" = "$before" ] || fail "CHANGELOG changed by a refused release"
# print mode writes nothing
printf 'kind: أمان\ntitle: ج\n- د\n' > "$T/changelog.d/c.md"
bash "$S" --version 1.1.0 >/dev/null
[ ! -e "$T/docs/releases/1.1.0.md" ] && [ -f "$T/changelog.d/c.md" ] && [ "$(cat "$T/VERSION")" = 1.0.0 ] || fail "print mode wrote files"
echo "release-notes edge cases: ok"
