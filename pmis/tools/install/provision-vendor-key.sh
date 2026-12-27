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
#   sudo bash provision-vendor-key.sh --key-file vendor.pub --fingerprint <sha256-hex> \
#     --integrity-key-file integrity.pub --integrity-fingerprint <sha256-hex>
#   sudo bash provision-vendor-key.sh --revoke
#
# The second placeholder, integrity-public-key.pub (code-integrity manifest
# signing, a separate purpose from update signing), is provisioned the same
# way with --integrity-key-file/--integrity-fingerprint and lands at
# $INSTALL_DIR/integrity-public-key.pub; point the code-integrity settings
# public_key_path at it. Both keys are validated before either is installed,
# so a bad integrity key never leaves a half-provisioned update key.
#
# Rotation is provisioning the new key the same way (atomic replace; the old
# key stops verifying at once). Revoke removes the provisioned key and
# updates are refused again until a key is provisioned or embedded. The
# private key never exists on a client. verify-update-package.sh uses the
# provisioned key only while the embedded key is missing/placeholder, only
# from the fixed root-owned path, and only when the fingerprint file matches.
set -euo pipefail

INSTALL_DIR="/etc/sham"
KEY_FILE="" FINGERPRINT="" INTEGRITY_KEY_FILE="" INTEGRITY_FINGERPRINT="" REVOKE=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --key-file) KEY_FILE="${2:-}"; shift 2 ;;
    --fingerprint) FINGERPRINT="${2:-}"; shift 2 ;;
    --integrity-key-file) INTEGRITY_KEY_FILE="${2:-}"; shift 2 ;;
    --integrity-fingerprint) INTEGRITY_FINGERPRINT="${2:-}"; shift 2 ;;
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
DEST_INTEGRITY_KEY="$INSTALL_DIR/integrity-public-key.pub"
DEST_INTEGRITY_FP="$INSTALL_DIR/integrity-public-key.fingerprint"

if (( REVOKE )); then
  rm -f "$DEST_KEY" "$DEST_FP" "$DEST_INTEGRITY_KEY" "$DEST_INTEGRITY_FP"
  echo "Provisioned vendor keys revoked: signed updates are refused until a real key is provisioned or embedded."
  exit 0
fi

# check_key <file> <fingerprint> <label>: real Ed25519 public key whose
# DER SHA-256 fingerprint equals the confirmed one; exits before any install.
check_key() {
  local file="$1" fingerprint="$2" label="$3" alg actual
  [[ -n $file && -f $file ]] || { echo "ERROR USAGE: $label public key PEM file is required" >&2; exit 2; }
  [[ $fingerprint =~ ^[0-9a-f]{64}$ ]] || { echo "ERROR USAGE: $label fingerprint must be the 64-hex SHA-256 fingerprint confirmed in Settings" >&2; exit 2; }
  if grep -qi 'REPLACE' "$file" || grep -qi 'Placeholder' "$file" || ! openssl pkey -pubin -in "$file" -noout >/dev/null 2>&1; then
    echo "ERROR PLACEHOLDER_KEY: $file is not a real public key" >&2; exit 16
  fi
  alg="$(openssl pkey -pubin -in "$file" -text -noout 2>/dev/null | head -1)"
  case "$alg" in *ED25519*|*Ed25519*) ;; *) echo "ERROR WRONG_KEY: $label is not an Ed25519 public key ($alg)" >&2; exit 12 ;; esac
  actual="$(openssl pkey -pubin -in "$file" -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)"
  if [[ $actual != "$fingerprint" ]]; then
    echo "ERROR WRONG_KEY: $label fingerprint mismatch (key is $actual, confirmed $fingerprint); nothing installed" >&2; exit 12
  fi
}
# install_key <file> <fingerprint> <dest-key> <dest-fingerprint>: atomic replace.
install_key() {
  local tmp_key tmp_fp
  tmp_key="$(mktemp "$INSTALL_DIR/.provision-key.XXXXXX")"
  tmp_fp="$(mktemp "$INSTALL_DIR/.provision-fp.XXXXXX")"
  cp -- "$1" "$tmp_key"
  printf '%s\n' "$2" > "$tmp_fp"
  chmod 644 "$tmp_key" "$tmp_fp"
  mv -f "$tmp_key" "$3"
  mv -f "$tmp_fp" "$4"
}

check_key "$KEY_FILE" "$FINGERPRINT" "update"
if [[ -n $INTEGRITY_KEY_FILE || -n $INTEGRITY_FINGERPRINT ]]; then
  check_key "$INTEGRITY_KEY_FILE" "$INTEGRITY_FINGERPRINT" "integrity"
fi

mkdir -p "$INSTALL_DIR"
install_key "$KEY_FILE" "$FINGERPRINT" "$DEST_KEY" "$DEST_FP"
echo "Vendor update public key provisioned (fingerprint $FINGERPRINT). Signed updates verify against it while the embedded key is a placeholder; provision a new key to rotate, --revoke to revoke."
if [[ -n $INTEGRITY_KEY_FILE ]]; then
  install_key "$INTEGRITY_KEY_FILE" "$INTEGRITY_FINGERPRINT" "$DEST_INTEGRITY_KEY" "$DEST_INTEGRITY_FP"
  echo "Vendor integrity public key provisioned (fingerprint $INTEGRITY_FINGERPRINT) at $DEST_INTEGRITY_KEY; set the code-integrity settings public_key_path to it."
fi
