#!/usr/bin/env bash
# Vendor key provisioned from Settings (architectural audit item 8, 2026-12-21):
# while the embedded key is still the placeholder, a real vendor public key
# entered in Settings and provisioned by root with its fingerprint confirmed
# verifies signed updates; rotation replaces it, revoke refuses again, and a
# fingerprint mismatch never installs.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/pkg" "$tmp/etc"
openssl genpkey -algorithm ed25519 -out "$tmp/vendor.key" 2>/dev/null
openssl pkey -in "$tmp/vendor.key" -pubout -out "$tmp/vendor.pub" 2>/dev/null
fp=$(openssl pkey -pubin -in "$tmp/vendor.pub" -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)
artifact="$tmp/pkg/app.tar.gz"; echo synthetic > "$artifact"
asha=$(sha256sum "$artifact" | cut -d' ' -f1)
cat > "$tmp/pkg/manifest.json" <<JSON
{"package_ref":"app.tar.gz","from_version":"1.0.0","to_version":"1.0.1","artifact_sha256":"$asha","commit":"0123456789abcdef0123456789abcdef01234567","signing_key_fingerprint":"$fp"}
JSON
openssl pkeyutl -sign -inkey "$tmp/vendor.key" -rawin -in "$tmp/pkg/manifest.json" -out "$tmp/pkg/manifest.json.sig"

verify() {
  SHAM_VERIFY_TEST_MODE=1 SHAM_PROVISIONED_KEY_DIR="$tmp/etc" \
    bash verify-update-package.sh --package "$tmp/pkg" --installed-version 1.0.0
}
# placeholder embedded + nothing provisioned: refused
if verify >/dev/null 2>&1; then echo "FAIL: placeholder verified a package"; exit 1; fi
echo "ok placeholder refused"
# fingerprint mismatch: never installs
if bash provision-vendor-key.sh --install-dir "$tmp/etc" --key-file "$tmp/vendor.pub" --fingerprint 0000000000000000000000000000000000000000000000000000000000000000 >/dev/null 2>&1; then
  echo "FAIL: fingerprint mismatch installed"; exit 1; fi
echo "ok fingerprint mismatch refused"
# provision the real key with its confirmed fingerprint: package verifies
bash provision-vendor-key.sh --install-dir "$tmp/etc" --key-file "$tmp/vendor.pub" --fingerprint "$fp" >/dev/null
verify >/dev/null || { echo "FAIL: provisioned key did not verify"; exit 1; }
echo "ok provisioned key verifies signed update"
# revoke: refused again
bash provision-vendor-key.sh --install-dir "$tmp/etc" --revoke >/dev/null
if verify >/dev/null 2>&1; then echo "FAIL: revoked key still verifies"; exit 1; fi
echo "ok revoke refuses again"
echo "provision-vendor-key: all cases pass"
