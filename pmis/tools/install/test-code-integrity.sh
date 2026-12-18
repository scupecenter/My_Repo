#!/usr/bin/env bash
# Fixture test for code-integrity.mjs: clean passes, tamper is detected, an unsigned manifest and
# an unsigned update descriptor are refused. No install, no network.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOOL="$HERE/code-integrity.mjs"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/root/pmis/apps/api/src" "$TMP/root/pmis/tools/install"
printf 'export const a = 1;\n' > "$TMP/root/pmis/apps/api/src/a.ts"
printf 'echo ok\n' > "$TMP/root/pmis/tools/install/run.sh"
printf 'not code\n' > "$TMP/root/pmis/apps/api/src/notes.txt"

node "$TOOL" keygen --private "$TMP/vendor-private.pem" --public "$TMP/integrity-public-key.pub" >/dev/null
node "$TOOL" generate --root "$TMP/root" --key "$TMP/vendor-private.pem" --out "$TMP/manifest.json" >/dev/null

# Clean tree passes.
node "$TOOL" verify --root "$TMP/root" --manifest "$TMP/manifest.json" --public-key "$TMP/integrity-public-key.pub" >/dev/null

# Tampering is detected.
printf 'export const a = 2; // tampered\n' > "$TMP/root/pmis/apps/api/src/a.ts"
if node "$TOOL" verify --root "$TMP/root" --manifest "$TMP/manifest.json" --public-key "$TMP/integrity-public-key.pub" 2>"$TMP/err"; then
  echo "FAIL: tamper was not detected" >&2; exit 1
fi
grep -q 'modified: pmis/apps/api/src/a.ts' "$TMP/err"
printf 'export const a = 1;\n' > "$TMP/root/pmis/apps/api/src/a.ts"

# An added code file is detected.
printf 'export const b = 1;\n' > "$TMP/root/pmis/apps/api/src/b.ts"
if node "$TOOL" verify --root "$TMP/root" --manifest "$TMP/manifest.json" --public-key "$TMP/integrity-public-key.pub" 2>/dev/null; then
  echo "FAIL: added file was not detected" >&2; exit 1
fi
rm "$TMP/root/pmis/apps/api/src/b.ts"

# An unsigned manifest is refused.
node -e "const fs=require('fs');const m=JSON.parse(fs.readFileSync('$TMP/manifest.json','utf8'));delete m.signature;fs.writeFileSync('$TMP/unsigned.json',JSON.stringify(m))"
if node "$TOOL" verify --root "$TMP/root" --manifest "$TMP/unsigned.json" --public-key "$TMP/integrity-public-key.pub" 2>/dev/null; then
  echo "FAIL: unsigned manifest was accepted" >&2; exit 1
fi

# An unsigned update descriptor is refused.
printf '{"payload":"update 1.2.3"}\n' > "$TMP/update.json"
if node "$TOOL" verify-update --descriptor "$TMP/update.json" --public-key "$TMP/integrity-public-key.pub" 2>/dev/null; then
  echo "FAIL: unsigned update was accepted" >&2; exit 1
fi

echo "code-integrity fixture test: clean passes, tamper/added/unsigned-manifest/unsigned-update detected"
