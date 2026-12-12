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
# tree, refuses to write the package over the private key's directory, and
# self-verifies the finished package with the derived public key before
# reporting success.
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
[[ "$TO_VERSION" =~ ^v?[0-9]+(\.[0-9]+)*(-[A-Za-z0-9.]+)?$ ]] \
  || { echo "ERROR USAGE: --to-version must be a dotted numeric version: $TO_VERSION" >&2; exit 2; }
if [[ -n "$FROM_VERSION" && ! "$FROM_VERSION" =~ ^v?[0-9]+(\.[0-9]+)*(-[A-Za-z0-9.]+)?$ ]]; then
  echo "ERROR USAGE: --from-version must be a dotted numeric version: $FROM_VERSION" >&2; exit 2
fi

PRIVATE_DIR="$(cd "$(dirname "$PRIVATE_KEY")" && pwd)"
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
OUT_DIR="$(cd "$OUT_DIR" && pwd)"
if [[ "$OUT_DIR" == "$PRIVATE_DIR" ]]; then
  echo "ERROR REFUSED: --out-dir is the private key directory; the package must not be assembled next to the key." >&2
  exit 1
fi

ARTIFACT_SHA256="$(sha256sum "$ARTIFACT" | awk '{print $1}')"
FINGERPRINT="$(openssl pkey -in "$PRIVATE_KEY" -pubout -outform DER 2>/dev/null | sha256sum | awk '{print $1}')"
ARTIFACT_NAME="$(basename "$PACKAGE_REF")"

cp "$ARTIFACT" "$OUT_DIR/$ARTIFACT_NAME"
{
  printf '{\n'
  printf '  "package_ref": "%s",\n' "$PACKAGE_REF"
  printf '  "from_version": "%s",\n' "$FROM_VERSION"
  printf '  "to_version": "%s",\n' "$TO_VERSION"
  printf '  "artifact_sha256": "%s",\n' "$ARTIFACT_SHA256"
  printf '  "signing_key_fingerprint": "%s",\n' "$FINGERPRINT"
  printf '  "commit": "%s"\n' "$COMMIT"
  printf '}\n'
} > "$OUT_DIR/manifest.json"

openssl pkeyutl -sign -inkey "$PRIVATE_KEY" -rawin \
  -in "$OUT_DIR/manifest.json" -out "$OUT_DIR/manifest.json.sig"

# Self-verify with the derived public key before declaring success, using
# the same check a client runs (signature + fingerprint + checksum).
TMP_PUB="$(mktemp)"; trap 'rm -f "$TMP_PUB"' EXIT
openssl pkey -in "$PRIVATE_KEY" -pubout -out "$TMP_PUB" >/dev/null 2>&1
openssl pkeyutl -verify -pubin -inkey "$TMP_PUB" -rawin \
  -in "$OUT_DIR/manifest.json" -sigfile "$OUT_DIR/manifest.json.sig" >/dev/null
[[ "$(sha256sum "$OUT_DIR/$ARTIFACT_NAME" | awk '{print $1}')" == "$ARTIFACT_SHA256" ]]

echo "Signed update package written to $OUT_DIR"
echo "  package_ref:             $PACKAGE_REF"
echo "  from_version:            ${FROM_VERSION:-(any older version)}"
echo "  to_version:              $TO_VERSION"
echo "  artifact_sha256:         $ARTIFACT_SHA256"
echo "  signing_key_fingerprint: $FINGERPRINT"
echo "  commit:                  $COMMIT"
echo "Ship the package directory only. The private key stays offline."
