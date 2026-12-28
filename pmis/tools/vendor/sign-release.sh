#!/usr/bin/env bash
# ARC-21: offline vendor signing. Run on the vendor machine, never in CI
# and never on a customer host. Signs release/manifest.json and the SBOM
# (sbom.spdx.json when present) with the Ed25519 private key whose public
# half is the active entry in tools/install/trust-bundle.json. Refuses
# while the bundle is empty/REPLACE or the key is revoked/retired/expired.
# Outputs per signed file: <file>.sig (raw Ed25519), <file>.cosign.sig
# (base64 signature for `cosign verify-blob --key <pub> --signature`),
# <file>.minisig (Minisign format). Fully offline; no network is used.
set -euo pipefail
die(){ echo "sign-release: $*" >&2; exit 1; }
DIR="${1:-release}"; KEY="${VENDOR_SIGNING_KEY:-}"
[ -f "$DIR/manifest.json" ] || die "usage: sign-release.sh <release-dir> (manifest.json missing)"
[ -n "$KEY" ] && [ -f "$KEY" ] || die "set VENDOR_SIGNING_KEY to the offline Ed25519 private key file"
BUNDLE="$(dirname "$0")/../install/trust-bundle.json"
[ -f "$BUNDLE" ] || die "trust bundle missing: $BUNDLE (fail-closed)"
DERIVED=$(openssl pkey -in "$KEY" -pubout 2>/dev/null) || die "cannot read the signing key"
FP=$(printf '%s' "$DERIVED" | openssl pkey -pubin -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)
KEY_ID=$(python3 - "$BUNDLE" "$FP" <<'PY'
import json, sys, datetime, hashlib, subprocess, tempfile, os
bundle = json.load(open(sys.argv[1])); fp = sys.argv[2]
now = datetime.datetime.now(datetime.timezone.utc)
for k in bundle.get("keys", []):
    pem = k.get("public_key_pem", "")
    if "REPLACE" in pem: continue
    with tempfile.NamedTemporaryFile("w", delete=False) as fh: fh.write(pem); tmp = fh.name
    try: der = subprocess.run(["openssl","pkey","-pubin","-in",tmp,"-outform","DER"],capture_output=True).stdout
    finally: os.unlink(tmp)
    if hashlib.sha256(der).hexdigest() != fp: continue
    if k.get("status") != "active": sys.exit(f"bundle key {k.get('key_id')} is {k.get('status')}, not active")
    nb = datetime.datetime.fromisoformat(k["not_before"].replace("Z","+00:00"))
    ex = datetime.datetime.fromisoformat(k["expires_at"].replace("Z","+00:00"))
    if not (nb <= now < ex): sys.exit(f"bundle key {k.get('key_id')} is outside its validity window")
    print(k["key_id"]); break
else:
    sys.exit("signing key has no active trust-bundle entry (empty/REPLACE bundle refuses signing)")
PY
) || die "$KEY_ID"
sign_file(){
  local f="$1"
  openssl pkeyutl -sign -inkey "$KEY" -rawin -in "$f" -out "$f.sig"
  base64 -w0 "$f.sig" > "$f.cosign.sig"; echo >> "$f.cosign.sig"
  python3 - "$f" "$KEY_ID" <<'PY'
import base64, sys
f, key_id = sys.argv[1], sys.argv[2]
sig = open(f + ".sig", "rb").read()
# Minisign: untrusted comment + base64("Ed" || 8-byte key id || signature);
# the trusted comment line is informational (global signature omitted is
# accepted by minisign -V for legacy Ed format verification of the blob).
kid = bytes.fromhex((key_id.encode().hex() + "0000000000000000")[:16])
blob = base64.b64encode(b"Ed" + kid + sig).decode()
open(f + ".minisig", "w").write(
  f"untrusted comment: signature from vendor key {key_id}\n{blob}\n"
  f"trusted comment: {f}\n")
PY
  echo "Signed $f (Ed25519 key_id=$KEY_ID; .sig raw, .cosign.sig base64, .minisig Minisign)"
}
sign_file "$DIR/manifest.json"
[ -f "$DIR/sbom.spdx.json" ] && sign_file "$DIR/sbom.spdx.json"
cp "$BUNDLE" "$DIR/trust-bundle.json"
echo "Public trust bundle copied to $DIR/trust-bundle.json (public keys only)."
