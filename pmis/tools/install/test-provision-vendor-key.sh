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
# rotation: a different vendor key replaces the trust root at once, so the
# package signed by the old key is refused; rotating back verifies again
openssl genpkey -algorithm ed25519 -out "$tmp/vendor2.key" 2>/dev/null
openssl pkey -in "$tmp/vendor2.key" -pubout -out "$tmp/vendor2.pub" 2>/dev/null
fp2=$(openssl pkey -pubin -in "$tmp/vendor2.pub" -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)
bash provision-vendor-key.sh --install-dir "$tmp/etc" --key-file "$tmp/vendor2.pub" --fingerprint "$fp2" >/dev/null
if verify >/dev/null 2>&1; then echo "FAIL: old key still verifies after rotation"; exit 1; fi
echo "ok rotation refuses the old key"
# integrity placeholder key: provisioned beside the update key, fingerprint
# recorded; a mismatched integrity fingerprint installs nothing
if bash provision-vendor-key.sh --install-dir "$tmp/etc" --key-file "$tmp/vendor.pub" --fingerprint "$fp" \
     --integrity-key-file "$tmp/vendor2.pub" --integrity-fingerprint 0000000000000000000000000000000000000000000000000000000000000000 >/dev/null 2>&1; then
  echo "FAIL: integrity fingerprint mismatch installed"; exit 1; fi
if verify >/dev/null 2>&1; then echo "FAIL: half-provisioned update key verifies"; exit 1; fi
bash provision-vendor-key.sh --install-dir "$tmp/etc" --key-file "$tmp/vendor.pub" --fingerprint "$fp" \
  --integrity-key-file "$tmp/vendor2.pub" --integrity-fingerprint "$fp2" >/dev/null
verify >/dev/null || { echo "FAIL: rotated-back key did not verify"; exit 1; }
[[ $(cat "$tmp/etc/integrity-public-key.fingerprint") == "$fp2" ]] || { echo "FAIL: integrity fingerprint not recorded"; exit 1; }
cmp -s "$tmp/vendor2.pub" "$tmp/etc/integrity-public-key.pub" || { echo "FAIL: integrity key not installed"; exit 1; }
echo "ok integrity key provisioned with fingerprint"
# revoke: refused again, integrity key removed too
bash provision-vendor-key.sh --install-dir "$tmp/etc" --revoke >/dev/null
if verify >/dev/null 2>&1; then echo "FAIL: revoked key still verifies"; exit 1; fi
[[ ! -e "$tmp/etc/integrity-public-key.pub" && ! -e "$tmp/etc/integrity-public-key.fingerprint" ]] || { echo "FAIL: revoked integrity key remains"; exit 1; }
echo "ok revoke refuses again"
echo "provision-vendor-key: all cases pass"
