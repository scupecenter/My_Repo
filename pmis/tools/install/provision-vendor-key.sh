#!/usr/bin/env bash
# Provision the real vendor public key entered in Settings (audit item 8).
#
# The embedded trusted-update-key.pub ships as a placeholder until release
# packaging embeds the vendor key; while it is a placeholder every signed
# update is refused, so an installation could never upgrade. The owner now
# enters the real vendor Ed25519 PUBLIC key in Settings > Activation (sealed,
# fingerprint shown, signature test there), exports it, and root provisions
# it here with the fingerprint confirmed out of band:
#
#   sudo bash provision-vendor-key.sh --key-file vendor.pub --fingerprint <sha256-hex>
#   sudo bash provision-vendor-key.sh --revoke
#
# Rotation is provisioning the new key the same way (atomic replace; the old
# key stops verifying at once). Revoke removes the provisioned key and
# updates are refused again until a key is provisioned or embedded. The
# private key never exists on a client. verify-update-package.sh uses the
# provisioned key only while the embedded key is missing/placeholder, only
# from the fixed root-owned path, and only when the fingerprint file matches.
set -euo pipefail

INSTALL_DIR="/etc/sham"
KEY_FILE="" FINGERPRINT="" REVOKE=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --key-file) KEY_FILE="${2:-}"; shift 2 ;;
    --fingerprint) FINGERPRINT="${2:-}"; shift 2 ;;
    --install-dir) INSTALL_DIR="${2:-}"; shift 2 ;; # tests only; production default is fixed
    --revoke) REVOKE=1; shift ;;
    *) echo "ERROR USAGE: unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [[ $INSTALL_DIR == "/etc/sham" && $EUID -ne 0 ]]; then
  echo "Run as root: sudo bash $0 --key-file <vendor.pub> --fingerprint <sha256-hex>" >&2; exit 1
fi
command -v openssl >/dev/null 2>&1 || { echo "ERROR: openssl is required" >&2; exit 2; }

DEST_KEY="$INSTALL_DIR/trusted-update-key.pub"
DEST_FP="$INSTALL_DIR/trusted-update-key.fingerprint"

if (( REVOKE )); then
  rm -f "$DEST_KEY" "$DEST_FP"
  echo "Provisioned vendor key revoked: signed updates are refused until a real key is provisioned or embedded."
  exit 0
fi

[[ -n $KEY_FILE && -f $KEY_FILE ]] || { echo "ERROR USAGE: --key-file <vendor public key PEM> is required" >&2; exit 2; }
[[ $FINGERPRINT =~ ^[0-9a-f]{64}$ ]] || { echo "ERROR USAGE: --fingerprint must be the 64-hex SHA-256 fingerprint confirmed in Settings" >&2; exit 2; }
if grep -qi 'REPLACE' "$KEY_FILE" || ! openssl pkey -pubin -in "$KEY_FILE" -noout >/dev/null 2>&1; then
  echo "ERROR PLACEHOLDER_KEY: $KEY_FILE is not a real public key" >&2; exit 16
fi
alg="$(openssl pkey -pubin -in "$KEY_FILE" -text -noout 2>/dev/null | head -1)"
case "$alg" in *ED25519*|*Ed25519*) ;; *) echo "ERROR WRONG_KEY: not an Ed25519 public key ($alg)" >&2; exit 12 ;; esac
actual="$(openssl pkey -pubin -in "$KEY_FILE" -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)"
if [[ $actual != "$FINGERPRINT" ]]; then
  echo "ERROR WRONG_KEY: fingerprint mismatch (key is $actual, confirmed $FINGERPRINT); nothing installed" >&2; exit 12
fi

mkdir -p "$INSTALL_DIR"
tmp_key="$(mktemp "$INSTALL_DIR/.trusted-update-key.XXXXXX")"
tmp_fp="$(mktemp "$INSTALL_DIR/.trusted-update-key-fp.XXXXXX")"
trap 'rm -f "$tmp_key" "$tmp_fp"' EXIT
cp -- "$KEY_FILE" "$tmp_key"
printf '%s\n' "$FINGERPRINT" > "$tmp_fp"
chmod 644 "$tmp_key" "$tmp_fp"
mv -f "$tmp_key" "$DEST_KEY"
mv -f "$tmp_fp" "$DEST_FP"
trap - EXIT
echo "Vendor public key provisioned (fingerprint $FINGERPRINT). Signed updates verify against it while the embedded key is a placeholder; provision a new key to rotate, --revoke to revoke."
