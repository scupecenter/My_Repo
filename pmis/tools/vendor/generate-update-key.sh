#!/usr/bin/env bash
# VENDOR SIDE ONLY — generate the Ed25519 key pair that signs update packages.
#
# This script is for the vendor's offline release machine. It must never be
# run on a client installation, and its private-key output must never be
# committed to the repository, shipped in a package, copied to a client, or
# stored on any network-connected build machine.
#
# Procedure (once):
#   1. On an offline / air-gapped vendor machine, run:
#        generate-update-key.sh --out-dir /secure/offline/sham-update-key
#      This creates sham-update-signing-key.pem (PRIVATE, mode 600) and
#      sham-update-signing-key.pub (public) there, and prints the public
#      key fingerprint (SHA-256 of the DER public key).
#   2. Back the private key up offline (e.g. encrypted removable media in a
#      safe, two copies, two locations). If it is lost, no further signed
#      updates can be issued for installations trusting this key.
#   3. Embed ONLY the public key into the release: replace
#      pmis/tools/install/trusted-update-key.pub with the .pub contents at
#      release packaging time, and record the printed fingerprint in the
#      release notes so operators can compare it out of band.
#   4. Sign each update package with sign-update-package.sh, on the offline
#      machine, then carry only the signed package (manifest + signature +
#      artifact) to wherever it is distributed.
#
# Key rotation:
#   Generate the new pair the same way. Ship the NEW public key inside an
#   update package signed by the OLD key (so existing installations verify
#   the package that introduces the new key with the key they already
#   trust); that package replaces trusted-update-key.pub on the client.
#   Packages after that are signed with the new private key. Never rotate
#   by shipping an unsigned key change.
#
# Revocation:
#   If a private key is suspected compromised, rotation alone is not
#   enough, because the compromised key can sign a package too. Ship a
#   revocation list (revoked key fingerprints) through a channel the
#   operator verifies out of band, have verify-update-package.sh refuse
#   revoked fingerprints, and re-embed a fresh public key via the installer
#   rather than via a package signed by the compromised key. Treat any
#   package signed after the suspected compromise time as untrusted.
#
# Safety built in: refuses to overwrite an existing key, refuses to write
# the private key inside a git working tree (so it cannot be committed by
# accident), and sets mode 600 on the private key.
set -euo pipefail

OUT_DIR="" KEY_NAME="sham-update-signing-key"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --out-dir)  OUT_DIR="${2:-}"; shift 2 ;;
    --key-name) KEY_NAME="${2:-}"; shift 2 ;;
    -h|--help)  sed -n 's/^# \{0,1\}//p' "$0" | head -60; exit 0 ;;
    *) echo "ERROR USAGE: unknown argument: $1" >&2; exit 2 ;;
  esac
done
[[ -n "$OUT_DIR" ]] || { echo "ERROR USAGE: --out-dir DIR is required (a directory OUTSIDE any git repository, on the offline vendor machine)" >&2; exit 2; }
command -v openssl >/dev/null 2>&1 || { echo "ERROR MISSING_OPENSSL: openssl is required" >&2; exit 2; }

mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"
PRIVATE_KEY="$OUT_DIR/$KEY_NAME.pem"
PUBLIC_KEY="$OUT_DIR/$KEY_NAME.pub"

if git -C "$OUT_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "ERROR REFUSED: $OUT_DIR is inside a git working tree." >&2
  echo "The private signing key must never live in a repository. Choose an offline directory outside any checkout." >&2
  exit 1
fi
for f in "$PRIVATE_KEY" "$PUBLIC_KEY"; do
  if [[ -e "$f" ]]; then
    echo "ERROR REFUSED: $f already exists; refusing to overwrite a signing key." >&2
    echo "Generate a rotation key under a different --key-name/--out-dir instead." >&2
    exit 1
  fi
done

umask 077
openssl genpkey -algorithm ED25519 -out "$PRIVATE_KEY" >/dev/null 2>&1
chmod 600 "$PRIVATE_KEY"
openssl pkey -in "$PRIVATE_KEY" -pubout -out "$PUBLIC_KEY" >/dev/null 2>&1
chmod 644 "$PUBLIC_KEY"

FINGERPRINT="$(openssl pkey -pubin -in "$PUBLIC_KEY" -outform DER | sha256sum | awk '{print $1}')"

echo "Vendor update signing key generated (Ed25519)."
echo "  PRIVATE key (offline only, never commit/ship): $PRIVATE_KEY (mode 600)"
echo "  Public key (embed at release packaging):       $PUBLIC_KEY"
echo "  Public key fingerprint (SHA-256 of DER):       $FINGERPRINT"
echo
echo "Next: back up the private key offline; replace"
echo "pmis/tools/install/trusted-update-key.pub with the public key above at"
echo "release packaging; record the fingerprint in the release notes."
