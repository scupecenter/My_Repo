#!/usr/bin/env bash
# ARC-21: offline vendor signing. Run on the vendor machine, never in CI
# and never on a customer host. Signs release/manifest.json with the
# Ed25519 private key whose public half is embedded at
# tools/install/trusted-update-key.pub, and refuses while that embedded
# key is still the REPLACE placeholder.
set -euo pipefail
die(){ echo "sign-release: $*" >&2; exit 1; }
DIR="${1:-release}"; KEY="${VENDOR_SIGNING_KEY:-}"
[ -f "$DIR/manifest.json" ] || die "usage: sign-release.sh <release-dir> (manifest.json missing)"
[ -n "$KEY" ] && [ -f "$KEY" ] || die "set VENDOR_SIGNING_KEY to the offline Ed25519 private key file"
PUB="$(dirname "$0")/../install/trusted-update-key.pub"
grep -qs 'REPLACE' "$PUB" && die "embedded public key is still the placeholder; embed the vendor public key at release packaging first"
# One trust source: the signing key must match the embedded public key.
DERIVED=$(openssl pkey -in "$KEY" -pubout 2>/dev/null) || die "cannot read the signing key"
EMBEDDED=$(cat "$PUB")
[ "$DERIVED" = "$EMBEDDED" ] || die "signing key does not match the embedded public key; refusing to sign a package customers would reject"
openssl pkeyutl -sign -inkey "$KEY" -rawin -in "$DIR/manifest.json" -out "$DIR/manifest.json.sig"
echo "Signed $DIR/manifest.json -> manifest.json.sig (Ed25519, key matches the embedded trust root)."
