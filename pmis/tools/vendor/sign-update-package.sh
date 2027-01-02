#!/usr/bin/env bash
# VENDOR SIDE ONLY — sign an update package with the offline Ed25519 key.
#
# Run this on the vendor's offline release machine, where the private key
# lives (see generate-update-key.sh for the full key-handling procedure,
# rotation, and revocation notes). The private key is read here and nowhere
# else: it is never copied into the package, never committed, and never
# shipped to a client. Clients verify with the embedded public key only
# (pmis/tools/install/verify-update-package.sh).
#
# Usage:
#   sign-update-package.sh \
#     --private-key /secure/offline/sham-update-signing-key.pem \
#     --artifact    /path/to/sham-pmis-1.4.0.tar.gz \
#     --package-ref sham-pmis-1.4.0.tar.gz \
#     --from-version 1.3.0 \
#     --to-version   1.4.0 \
#     --commit       <full 40-hex git commit the package installs> \
#     --out-dir      /path/to/package-1.4.0
#
# --from-version is optional; omit it for a package that may be applied
# from any older version. When present, clients on any other version
# refuse the package.
#
# Output package directory:
#   manifest.json       package_ref, from_version, to_version,
#                       artifact_sha256, signing_key_fingerprint, commit
#   manifest.json.sig   raw Ed25519 signature over manifest.json bytes
#   <package_ref>       copy of the artifact, under the package_ref name
#
# Safety built in: refuses a private key that sits inside a git working
# tree; refuses to assemble the package in, above or below the private
# key's directory; refuses an artifact that IS the private key (same file,
# hard link, or private-key content under any name) so the key can never
# be copied into a package; refuses to overwrite anything already in
# --out-dir; and self-verifies the finished package with the derived
# public key before reporting success. The artifact is snapshotted once
# and the signed checksum is taken over that snapshot, so the bytes hashed
# are exactly the bytes shipped.
set -euo pipefail

PRIVATE_KEY="" ARTIFACT="" PACKAGE_REF="" FROM_VERSION="" TO_VERSION="" OUT_DIR="" COMMIT=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --private-key)  PRIVATE_KEY="${2:-}"; shift 2 ;;
    --artifact)     ARTIFACT="${2:-}"; shift 2 ;;
    --package-ref)  PACKAGE_REF="${2:-}"; shift 2 ;;
    --from-version) FROM_VERSION="${2:-}"; shift 2 ;;
    --to-version)   TO_VERSION="${2:-}"; shift 2 ;;
    --out-dir)      OUT_DIR="${2:-}"; shift 2 ;;
    --commit)       COMMIT="${2:-}"; shift 2 ;;
    -h|--help)      sed -n 's/^# \{0,1\}//p' "$0" | head -50; exit 0 ;;
    *) echo "ERROR USAGE: unknown argument: $1" >&2; exit 2 ;;
  esac
done

for pair in "private-key:$PRIVATE_KEY" "artifact:$ARTIFACT" "package-ref:$PACKAGE_REF" \
            "to-version:$TO_VERSION" "out-dir:$OUT_DIR" "commit:$COMMIT"; do
  [[ -n "${pair#*:}" ]] || { echo "ERROR USAGE: --${pair%%:*} is required" >&2; exit 2; }
done
COMMIT="$(printf '%s' "$COMMIT" | tr '[:upper:]' '[:lower:]')"
[[ "$COMMIT" =~ ^[0-9a-f]{40}$ ]] || { echo "ERROR USAGE: --commit must be a full 40-hex git commit: $COMMIT" >&2; exit 2; }
command -v openssl >/dev/null 2>&1 || { echo "ERROR MISSING_OPENSSL: openssl is required" >&2; exit 2; }
[[ -f "$PRIVATE_KEY" ]] || { echo "ERROR: private key not found: $PRIVATE_KEY" >&2; exit 1; }
[[ -f "$ARTIFACT" ]]    || { echo "ERROR: artifact not found: $ARTIFACT" >&2; exit 1; }

# Values go into JSON verbatim; keep them to a safe, unambiguous charset.
for pair in "package-ref:$PACKAGE_REF" "from-version:$FROM_VERSION" "to-version:$TO_VERSION"; do
  v="${pair#*:}"
  if [[ -n "$v" && ! "$v" =~ ^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$ ]]; then
    echo "ERROR USAGE: --${pair%%:*} contains unsupported characters: $v" >&2; exit 2
  fi
done
# package_ref is a name inside the package, never a path out of it.
IFS='/' read -r -a REF_PARTS <<< "$PACKAGE_REF"
for part in "${REF_PARTS[@]}"; do
  if [[ -z "$part" || "$part" == "." || "$part" == ".." ]]; then
    echo "ERROR USAGE: --package-ref contains an empty, '.' or '..' path component: $PACKAGE_REF" >&2; exit 2
  fi
done
ARTIFACT_NAME="$(basename "$PACKAGE_REF")"
case "$ARTIFACT_NAME" in
  manifest.json|manifest.json.sig)
    echo "ERROR USAGE: --package-ref must not name the manifest or its signature: $PACKAGE_REF" >&2; exit 2 ;;
esac
[[ "$TO_VERSION" =~ ^v?[0-9]+(\.[0-9]+)*(-[A-Za-z0-9.]+)?$ ]] \
  || { echo "ERROR USAGE: --to-version must be a dotted numeric version: $TO_VERSION" >&2; exit 2; }
if [[ -n "$FROM_VERSION" && ! "$FROM_VERSION" =~ ^v?[0-9]+(\.[0-9]+)*(-[A-Za-z0-9.]+)?$ ]]; then
  echo "ERROR USAGE: --from-version must be a dotted numeric version: $FROM_VERSION" >&2; exit 2
fi

PRIVATE_KEY="$(readlink -f -- "$PRIVATE_KEY")"
ARTIFACT="$(readlink -f -- "$ARTIFACT")"
# The artifact must never be the private key itself, under any name or
# link: copying it would ship the vendor private key inside the package.
if [[ "$ARTIFACT" == "$PRIVATE_KEY" || "$ARTIFACT" -ef "$PRIVATE_KEY" ]]; then
  echo "ERROR REFUSED: --artifact is the private signing key; refusing to copy a private key into an update package." >&2
  exit 1
fi
if [[ "$ARTIFACT_NAME" == "$(basename "$PRIVATE_KEY")" ]]; then
  echo "ERROR REFUSED: --package-ref names the artifact like the private key file ($ARTIFACT_NAME); refusing, so a package can never appear to carry the key." >&2
  exit 1
fi
PRIVATE_DIR="$(cd "$(dirname "$PRIVATE_KEY")" && pwd -P)"
if git -C "$PRIVATE_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "ERROR REFUSED: the private key is inside a git working tree ($PRIVATE_DIR)." >&2
  echo "Move it offline, outside any repository, before signing. It must never be committed." >&2
  exit 1
fi

key_alg="$(openssl pkey -in "$PRIVATE_KEY" -text -noout 2>/dev/null | head -1)" \
  || { echo "ERROR: cannot read private key: $PRIVATE_KEY" >&2; exit 1; }
case "$key_alg" in
  *ED25519*|*Ed25519*) ;;
  *) echo "ERROR: private key is not Ed25519 ($key_alg); generate one with generate-update-key.sh" >&2; exit 1 ;;
esac

mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd -P)"
# The package directory must not be the key directory, inside it, or a
# parent of it (assembling above the key would ship the key with the
# package; assembling inside it would mix package files with the key).
case "$OUT_DIR/" in
  "$PRIVATE_DIR"/*)
    echo "ERROR REFUSED: --out-dir is the private key directory or inside it; the package must not be assembled next to the key." >&2; exit 1 ;;
esac
case "$PRIVATE_DIR/" in
  "$OUT_DIR"/*)
    echo "ERROR REFUSED: --out-dir contains the private key directory; shipping that package would ship the private key." >&2; exit 1 ;;
esac
# Nothing already in --out-dir is ever overwritten — in particular not a
# key file that happens to sit there under a package file name.
for dest in "$OUT_DIR/$ARTIFACT_NAME" "$OUT_DIR/manifest.json" "$OUT_DIR/manifest.json.sig"; do
  if [[ -e "$dest" || -L "$dest" ]]; then
    echo "ERROR REFUSED: $dest already exists; refusing to overwrite it. Sign into an empty --out-dir." >&2
    exit 1
  fi
  if [[ "$dest" -ef "$PRIVATE_KEY" ]]; then
    echo "ERROR REFUSED: $dest is the private signing key; refusing to overwrite it." >&2
    exit 1
  fi
done

FINGERPRINT="$(openssl pkey -in "$PRIVATE_KEY" -pubout -outform DER 2>/dev/null | sha256sum | awk '{print $1}')"

# Snapshot the artifact exactly once, inside --out-dir. The private-key
# content check, the signed checksum and the shipped file all use this
# snapshot, so the artifact cannot be swapped between hashing and copying,
# and a copy of the private key under another name is still refused.
TMP_ARTIFACT="$(mktemp "$OUT_DIR/.tmp-artifact.XXXXXX")"
TMP_MANIFEST="$(mktemp "$OUT_DIR/.tmp-manifest.XXXXXX")"
TMP_SIGNATURE="$(mktemp "$OUT_DIR/.tmp-signature.XXXXXX")"
TMP_PUB="$(mktemp)"
PACKAGE_COMPLETE=0
CREATED_ARTIFACT=0 CREATED_MANIFEST=0 CREATED_SIGNATURE=0
cleanup_signing() {
  rm -f "$TMP_ARTIFACT" "$TMP_MANIFEST" "$TMP_SIGNATURE" "$TMP_PUB"
  # A failed signing leaves no half-assembled package behind that could be
  # mistaken for a signed one. Only files this run linked are removed;
  # pre-existing files were refused above and are never touched.
  if [[ "$PACKAGE_COMPLETE" != "1" ]]; then
    [[ "$CREATED_ARTIFACT" == "1" ]] && rm -f -- "$OUT_DIR/$ARTIFACT_NAME"
    [[ "$CREATED_MANIFEST" == "1" ]] && rm -f -- "$OUT_DIR/manifest.json"
    [[ "$CREATED_SIGNATURE" == "1" ]] && rm -f -- "$OUT_DIR/manifest.json.sig"
  fi
}
trap cleanup_signing EXIT
cat -- "$ARTIFACT" > "$TMP_ARTIFACT"
if grep -aq -- '-----BEGIN [A-Z ]*PRIVATE KEY-----' "$TMP_ARTIFACT"; then
  echo "ERROR REFUSED: the artifact contains private-key material; refusing to copy a private key into an update package." >&2
  exit 1
fi
ARTIFACT_SHA256="$(sha256sum -- "$TMP_ARTIFACT" | awk '{print $1}')"
chmod 644 "$TMP_ARTIFACT"
# Hard-link into place: fails rather than overwriting anything that
# appeared in --out-dir meanwhile.
ln -- "$TMP_ARTIFACT" "$OUT_DIR/$ARTIFACT_NAME" \
  || { echo "ERROR REFUSED: $OUT_DIR/$ARTIFACT_NAME already exists; refusing to overwrite it." >&2; exit 1; }
CREATED_ARTIFACT=1
{
  printf '{\n'
  printf '  "package_ref": "%s",\n' "$PACKAGE_REF"
  printf '  "from_version": "%s",\n' "$FROM_VERSION"
  printf '  "to_version": "%s",\n' "$TO_VERSION"
  printf '  "artifact_sha256": "%s",\n' "$ARTIFACT_SHA256"
  printf '  "signing_key_fingerprint": "%s",\n' "$FINGERPRINT"
  printf '  "commit": "%s"\n' "$COMMIT"
  printf '}\n'
} > "$TMP_MANIFEST"
chmod 644 "$TMP_MANIFEST"
ln -- "$TMP_MANIFEST" "$OUT_DIR/manifest.json" \
  || { echo "ERROR REFUSED: $OUT_DIR/manifest.json already exists; refusing to overwrite it." >&2; exit 1; }
CREATED_MANIFEST=1

openssl pkeyutl -sign -inkey "$PRIVATE_KEY" -rawin \
  -in "$OUT_DIR/manifest.json" -out "$TMP_SIGNATURE"
chmod 644 "$TMP_SIGNATURE"
ln -- "$TMP_SIGNATURE" "$OUT_DIR/manifest.json.sig" \
  || { echo "ERROR REFUSED: $OUT_DIR/manifest.json.sig already exists; refusing to overwrite it." >&2; exit 1; }
CREATED_SIGNATURE=1

# Self-verify with the derived public key before declaring success, using
# the same check a client runs (signature + fingerprint + checksum).
openssl pkey -in "$PRIVATE_KEY" -pubout -out "$TMP_PUB" >/dev/null 2>&1
openssl pkeyutl -verify -pubin -inkey "$TMP_PUB" -rawin \
  -in "$OUT_DIR/manifest.json" -sigfile "$OUT_DIR/manifest.json.sig" >/dev/null
[[ "$(sha256sum "$OUT_DIR/$ARTIFACT_NAME" | awk '{print $1}')" == "$ARTIFACT_SHA256" ]]

PACKAGE_COMPLETE=1
echo "Signed update package written to $OUT_DIR"
echo "  package_ref:             $PACKAGE_REF"
echo "  from_version:            ${FROM_VERSION:-(any older version)}"
echo "  to_version:              $TO_VERSION"
echo "  artifact_sha256:         $ARTIFACT_SHA256"
echo "  signing_key_fingerprint: $FINGERPRINT"
echo "  commit:                  $COMMIT"
echo "Ship the package directory only. The private key stays offline."
