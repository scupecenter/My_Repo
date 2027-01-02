#!/usr/bin/env bash
# ARC-21: vendor release-key generation, rotation and verification.
# Run ONLY on the vendor machine, never in CI and never on a customer host.
# The private key is written only inside the named vault directory (0600,
# directory 0700), never inside a git working tree, and is never printed.
# No key is fabricated here: generation is an explicit owner action, and
# until it happens the embedded public key stays the REPLACE placeholder
# and releases stay unsigned drafts (Master decision 804).
set -euo pipefail
die(){ echo "release-key: $*" >&2; exit 1; }
cmd="${1:-}"; vault="${2:-}"
[ -n "$cmd" ] && [ -n "$vault" ] || die "usage: release-key.sh generate|rotate|fingerprint <vault-dir>"
mkdir -p "$vault"; chmod 700 "$vault"
vault_abs=$(cd "$vault" && pwd -P)
if top=$(git -C "$vault_abs" rev-parse --show-toplevel 2>/dev/null); then
  case "$vault_abs" in "$top"|"$top"/*) die "vault directory is inside a git working tree ($top); keep the private key outside any repository";; esac
fi
priv="$vault_abs/vendor-signing-key.pem"; pub="$vault_abs/vendor-signing-key.pub"
fingerprint(){ openssl pkey -pubin -in "$1" -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1; }
generate(){
  umask 077
  openssl genpkey -algorithm ED25519 -out "$priv" 2>/dev/null || die "openssl Ed25519 generation failed"
  chmod 600 "$priv"
  openssl pkey -in "$priv" -pubout -out "$pub" 2>/dev/null || die "public key derivation failed"
  chmod 644 "$pub"
  echo "generated Ed25519 release key in vault: $vault_abs"
  echo "public key: $pub"
  echo "public key SHA-256 fingerprint: $(fingerprint "$pub")"
  # ARC-21 public trust bundle: public keys only, safe to ship to customers.
  python3 - "$vault_abs" "$pub" <<'PYEOF'
import json, sys, datetime, hashlib, subprocess, os
vault, pub = sys.argv[1], sys.argv[2]
pem = open(pub).read()
der = subprocess.run(["openssl","pkey","-pubin","-in",pub,"-outform","DER"],capture_output=True).stdout
fp = hashlib.sha256(der).hexdigest()
now = datetime.datetime.now(datetime.timezone.utc)
days = int(os.environ.get("RELEASE_KEY_VALID_DAYS", "365"))
bundle_path = os.path.join(vault, "trust-bundle.json")
bundle = {"bundle_version": 0, "keys": []}
if os.path.exists(bundle_path):
    bundle = json.load(open(bundle_path))
    for k in bundle["keys"]:
        if k["status"] == "active": k["status"] = "retired"
bundle["bundle_version"] = int(bundle.get("bundle_version", 0)) + 1
bundle["keys"].append({
    "key_id": "vendor-" + fp[:16], "public_key_pem": pem, "status": "active",
    "not_before": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
    "expires_at": (now + datetime.timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")})
json.dump(bundle, open(bundle_path, "w"), indent=2)
print(f"trust bundle: {bundle_path} (bundle_version={bundle['bundle_version']}, active key_id=vendor-{fp[:16]}, public keys only)")
PYEOF
  echo "next: ship the public trust-bundle.json at pmis/tools/install/trust-bundle.json in release packaging, record fingerprint, active_key_id and trust_bundle_version in Settings > Security > Release signing (security.release_signing), and keep the private key only in this vault (offline backup, 0600). Revoke by setting the bundle entry status to revoked and bumping bundle_version."
}
case "$cmd" in
  generate)
    [ ! -e "$priv" ] || die "a private key already exists in $vault_abs; use rotate so the old key is archived, never overwritten"
    generate ;;
  rotate)
    [ -f "$priv" ] && [ -f "$pub" ] || die "no existing key in $vault_abs; use generate first"
    stamp=$(date -u +%Y%m%dT%H%M%SZ); old_fp=$(fingerprint "$pub")
    mv "$priv" "$vault_abs/vendor-signing-key.$stamp.pem"; chmod 600 "$vault_abs/vendor-signing-key.$stamp.pem"
    mv "$pub" "$vault_abs/vendor-signing-key.$stamp.pub"
    generate
    printf '{"rotated_at":"%s","old_fingerprint":"%s","new_fingerprint":"%s","overlap":"keep the old public key trusted until every customer has a release signed with the new key"}\n' \
      "$stamp" "$old_fp" "$(fingerprint "$pub")" > "$vault_abs/rotation-$stamp.json"
    echo "rotation record: $vault_abs/rotation-$stamp.json (old private key archived 0600, never deleted by this tool)" ;;
  fingerprint)
    [ -f "$pub" ] || die "no public key in $vault_abs"
    fingerprint "$pub" ;;
  *) die "unknown command: $cmd" ;;
esac
