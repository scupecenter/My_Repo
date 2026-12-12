#!/usr/bin/env bash
# Sham PMIS: verify a vendor-signed update package before it is applied.
#
# Trust model
#   * The vendor signs update packages OFFLINE with an Ed25519 private key.
#   * Only the matching PUBLIC key ships to client installations, embedded at
#     pmis/tools/install/trusted-update-key.pub (next to this script).
#   * No private key ever exists on a client. This script needs only openssl.
#
# Package layout (a directory, or the three files passed individually):
#   manifest.json       JSON object, exactly these fields are read:
#                         package_ref              artifact file name / release ref
#                         from_version             optional; if present and non-empty
#                                                  it must equal the installed version
#                         to_version               version this package installs
#                         artifact_sha256          hex SHA-256 of the artifact file
#                         commit                   full 40-hex git commit the package installs;
#                                                  update.sh refuses a pulled tree whose HEAD differs
#                         signing_key_fingerprint  hex SHA-256 of the DER (SubjectPublicKeyInfo)
#                                                  encoding of the vendor public key
#   manifest.json.sig   raw Ed25519 signature over the exact bytes of manifest.json
#   <package_ref>       the artifact file (basename of package_ref, inside the package dir)
#
# Checks, in order, each with its own message and exit code:
#   16 PLACEHOLDER_KEY / MISSING_KEY  embedded key missing or still the REPLACE
#                                     placeholder while signed updates are required
#   10 UNSIGNED                       manifest or signature file missing/empty
#   17 INVALID_MANIFEST               manifest is not parseable / a required field is absent
#   12 WRONG_KEY                      manifest fingerprint != embedded key fingerprint
#   11 TAMPERED_SIGNATURE             Ed25519 signature does not verify over the manifest
#   18 MISSING_ARTIFACT               artifact file not found
#   14 CHECKSUM_MISMATCH              artifact SHA-256 != manifest artifact_sha256
#   15 FROM_VERSION_MISMATCH          from_version present but != installed version
#   13 DOWNGRADE                      to_version <= installed version
#   19 MISSING_INSTALLED_VERSION      installed version unknown while signed updates required
#    2 usage error
#    0 verified
#
# Usage:
#   verify-update-package.sh --package DIR --installed-version X.Y.Z
#   verify-update-package.sh --manifest M --signature S --artifact A \
#                            --installed-version X.Y.Z [--public-key K]
#
# Environment:
#   SHAM_INSTALLED_VERSION        installed version if --installed-version is absent
#   SHAM_REQUIRE_SIGNED_UPDATES   1 (default) = refuse placeholder/missing key and
#                                 unknown installed version; 0 = explicit opt-out,
#                                 warn loudly and skip those two refusals only.
#                                 A presented package is still fully verified.
#   SHAM_TRUSTED_UPDATE_KEY       override path of the embedded public key
#                                 (release packaging / tests; default: next to this script)
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PUBLIC_KEY="${SHAM_TRUSTED_UPDATE_KEY:-$SCRIPT_DIR/trusted-update-key.pub}"
REQUIRE_SIGNED="${SHAM_REQUIRE_SIGNED_UPDATES:-1}"
INSTALLED_VERSION="${SHAM_INSTALLED_VERSION:-}"
PACKAGE_DIR="" MANIFEST="" SIGNATURE="" ARTIFACT=""

usage() { sed -n 's/^# \{0,1\}//p' "$0" | sed -n '/^Usage:/,/^$/p' >&2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --package)           PACKAGE_DIR="${2:-}"; shift 2 ;;
    --manifest)          MANIFEST="${2:-}"; shift 2 ;;
    --signature)         SIGNATURE="${2:-}"; shift 2 ;;
    --artifact)          ARTIFACT="${2:-}"; shift 2 ;;
    --installed-version) INSTALLED_VERSION="${2:-}"; shift 2 ;;
    --public-key)        PUBLIC_KEY="${2:-}"; shift 2 ;;
    --require-signed)    REQUIRE_SIGNED="${2:-}"; shift 2 ;;
    -h|--help)           usage; exit 0 ;;
    *) echo "ERROR USAGE: unknown argument: $1" >&2; usage; exit 2 ;;
  esac
done

case "$REQUIRE_SIGNED" in
  0|1) ;;
  *) echo "ERROR USAGE: SHAM_REQUIRE_SIGNED_UPDATES/--require-signed must be 0 or 1 (got: $REQUIRE_SIGNED)" >&2; exit 2 ;;
esac
command -v openssl >/dev/null 2>&1 || { echo "ERROR MISSING_OPENSSL: openssl is required to verify update packages" >&2; exit 2; }

if [[ -n "$PACKAGE_DIR" ]]; then
  [[ -d "$PACKAGE_DIR" ]] || { echo "ERROR UNSIGNED: update package directory not found: $PACKAGE_DIR" >&2; exit 10; }
  MANIFEST="${MANIFEST:-$PACKAGE_DIR/manifest.json}"
  SIGNATURE="${SIGNATURE:-$PACKAGE_DIR/manifest.json.sig}"
fi
[[ -n "$MANIFEST" && -n "$SIGNATURE" ]] || { echo "ERROR USAGE: pass --package DIR or both --manifest and --signature" >&2; usage; exit 2; }

# --- 1. Embedded public key must be real when signed updates are required ---
key_is_placeholder() {
  [[ ! -f "$PUBLIC_KEY" ]] && return 0
  grep -qi 'REPLACE' "$PUBLIC_KEY" 2>/dev/null && return 0
  openssl pkey -pubin -in "$PUBLIC_KEY" -noout >/dev/null 2>&1 || return 0
  return 1
}
if key_is_placeholder; then
  if [[ "$REQUIRE_SIGNED" == "1" ]]; then
    if [[ ! -f "$PUBLIC_KEY" ]]; then
      echo "ERROR MISSING_KEY: trusted update public key not found: $PUBLIC_KEY" >&2
      echo "Refusing update: signed updates are required (SHAM_REQUIRE_SIGNED_UPDATES=1) but no vendor public key is embedded." >&2
    else
      echo "ERROR PLACEHOLDER_KEY: $PUBLIC_KEY still contains the REPLACE placeholder (or is not a valid public key)." >&2
      echo "Refusing update: release packaging must embed the real vendor public key before signed updates can be verified." >&2
    fi
    exit 16
  fi
  echo "WARNING: SHAM_REQUIRE_SIGNED_UPDATES=0 and no usable vendor public key at $PUBLIC_KEY — update package CANNOT be verified and is NOT trusted." >&2
  exit 0
fi

# The embedded key must be Ed25519, the only algorithm this verifier accepts.
key_alg="$(openssl pkey -pubin -in "$PUBLIC_KEY" -text -noout 2>/dev/null | head -1)"
case "$key_alg" in
  *ED25519*|*Ed25519*) ;;
  *) echo "ERROR WRONG_KEY: embedded key at $PUBLIC_KEY is not an Ed25519 public key ($key_alg)" >&2; exit 12 ;;
esac

# --- 2. Manifest and signature must both be present (unsigned = refused) ----
if [[ ! -s "$MANIFEST" ]]; then
  echo "ERROR UNSIGNED: update manifest missing or empty: $MANIFEST" >&2; exit 10
fi
if [[ ! -s "$SIGNATURE" ]]; then
  echo "ERROR UNSIGNED: update package has no signature file ($SIGNATURE); unsigned updates are refused." >&2; exit 10
fi

# --- 3. Parse manifest fields (flat string fields; python3 if present) ------
manifest_field() {
  local field="$1"
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$MANIFEST" "$field" <<'PY'
import json, sys
try:
    with open(sys.argv[1], "rb") as fh:
        data = json.load(fh)
except Exception:
    sys.exit(3)
if not isinstance(data, dict):
    sys.exit(3)
value = data.get(sys.argv[2])
if value is None:
    print("")
elif isinstance(value, str):
    print(value)
else:
    sys.exit(4)
PY
  else
    # Fallback for a flat JSON object with string values.
    sed -n "s/.*\"$field\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" "$MANIFEST" | head -1
  fi
}

PACKAGE_REF="$(manifest_field package_ref)";        rc=$?
[[ $rc -eq 0 ]] || { echo "ERROR INVALID_MANIFEST: $MANIFEST is not a valid JSON object with string fields" >&2; exit 17; }
FROM_VERSION="$(manifest_field from_version)"
TO_VERSION="$(manifest_field to_version)"
ARTIFACT_SHA256="$(manifest_field artifact_sha256)"
MANIFEST_FINGERPRINT="$(manifest_field signing_key_fingerprint)"
PACKAGE_COMMIT="$(manifest_field commit)"

for pair in "package_ref:$PACKAGE_REF" "to_version:$TO_VERSION" \
            "artifact_sha256:$ARTIFACT_SHA256" "signing_key_fingerprint:$MANIFEST_FINGERPRINT" "commit:$PACKAGE_COMMIT"; do
  if [[ -z "${pair#*:}" ]]; then
    echo "ERROR INVALID_MANIFEST: required field '${pair%%:*}' is missing or empty in $MANIFEST" >&2; exit 17
  fi
done

normalize_hex() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed 's/^sha256://; s/://g; s/[[:space:]]//g'; }
ARTIFACT_SHA256="$(normalize_hex "$ARTIFACT_SHA256")"
MANIFEST_FINGERPRINT="$(normalize_hex "$MANIFEST_FINGERPRINT")"
[[ "$ARTIFACT_SHA256" =~ ^[0-9a-f]{64}$ ]] || { echo "ERROR INVALID_MANIFEST: artifact_sha256 is not a 64-hex-digit SHA-256" >&2; exit 17; }
[[ "$MANIFEST_FINGERPRINT" =~ ^[0-9a-f]{64}$ ]] || { echo "ERROR INVALID_MANIFEST: signing_key_fingerprint is not a 64-hex-digit SHA-256" >&2; exit 17; }
PACKAGE_COMMIT="$(printf '%s' "$PACKAGE_COMMIT" | tr '[:upper:]' '[:lower:]')"
[[ "$PACKAGE_COMMIT" =~ ^[0-9a-f]{40}$ ]] || { echo "ERROR INVALID_MANIFEST: commit is not a full 40-hex git commit" >&2; exit 17; }

# --- 4. The manifest must name the embedded key (wrong key = refused) -------
KEY_FINGERPRINT="$(openssl pkey -pubin -in "$PUBLIC_KEY" -outform DER 2>/dev/null | sha256sum | awk '{print $1}')"
if [[ "$MANIFEST_FINGERPRINT" != "$KEY_FINGERPRINT" ]]; then
  echo "ERROR WRONG_KEY: package was signed for key fingerprint $MANIFEST_FINGERPRINT but this installation trusts $KEY_FINGERPRINT." >&2
  echo "Refusing update: the package does not come from the trusted vendor key." >&2
  exit 12
fi

# --- 5. Ed25519 signature over the exact manifest bytes ----------------------
if ! openssl pkeyutl -verify -pubin -inkey "$PUBLIC_KEY" -rawin \
       -in "$MANIFEST" -sigfile "$SIGNATURE" >/dev/null 2>&1; then
  echo "ERROR TAMPERED_SIGNATURE: Ed25519 signature does not verify over $MANIFEST." >&2
  echo "Refusing update: the manifest was altered after signing, or signed by a different key." >&2
  exit 11
fi

# --- 6. Artifact must exist and match the signed checksum --------------------
if [[ -z "$ARTIFACT" && -n "$PACKAGE_DIR" ]]; then
  ARTIFACT="$PACKAGE_DIR/$(basename "$PACKAGE_REF")"
fi
[[ -n "$ARTIFACT" ]] || { echo "ERROR USAGE: pass --artifact or --package" >&2; exit 2; }
if [[ ! -f "$ARTIFACT" ]]; then
  echo "ERROR MISSING_ARTIFACT: artifact file not found: $ARTIFACT (package_ref: $PACKAGE_REF)" >&2; exit 18
fi
ACTUAL_SHA256="$(sha256sum "$ARTIFACT" | awk '{print $1}')"
if [[ "$ACTUAL_SHA256" != "$ARTIFACT_SHA256" ]]; then
  echo "ERROR CHECKSUM_MISMATCH: artifact $ARTIFACT has SHA-256 $ACTUAL_SHA256 but the signed manifest says $ARTIFACT_SHA256." >&2
  echo "Refusing update: the artifact was altered or corrupted after signing." >&2
  exit 14
fi

# --- 7. Version guards: from_version match, no downgrade ---------------------
# Compare dotted-numeric versions (leading v and any -suffix ignored for the
# numeric comparison). Prints -1, 0 or 1 for $1 vs $2; exits 1 if unparsable.
version_cmp() {
  awk -v a="$1" -v b="$2" 'BEGIN {
    sub(/^v/, "", a); sub(/^v/, "", b); sub(/-.*/, "", a); sub(/-.*/, "", b)
    if (a !~ /^[0-9]+(\.[0-9]+)*$/ || b !~ /^[0-9]+(\.[0-9]+)*$/) exit 1
    na = split(a, A, "."); nb = split(b, B, "."); n = (na > nb ? na : nb)
    for (i = 1; i <= n; i++) {
      x = (i <= na ? A[i] + 0 : 0); y = (i <= nb ? B[i] + 0 : 0)
      if (x < y) { print -1; exit 0 }
      if (x > y) { print 1;  exit 0 }
    }
    print 0
  }'
}

if [[ -z "$INSTALLED_VERSION" ]]; then
  if [[ "$REQUIRE_SIGNED" == "1" ]]; then
    echo "ERROR MISSING_INSTALLED_VERSION: installed version unknown; pass --installed-version or set SHAM_INSTALLED_VERSION so the downgrade guard can run." >&2
    exit 19
  fi
  echo "WARNING: installed version unknown and SHAM_REQUIRE_SIGNED_UPDATES=0 — downgrade guard skipped." >&2
else
  if [[ -n "$FROM_VERSION" ]]; then
    cmp="$(version_cmp "$FROM_VERSION" "$INSTALLED_VERSION")" \
      || { echo "ERROR INVALID_MANIFEST: unparsable version (from_version=$FROM_VERSION installed=$INSTALLED_VERSION)" >&2; exit 17; }
    if [[ "$cmp" != "0" ]]; then
      echo "ERROR FROM_VERSION_MISMATCH: package upgrades from $FROM_VERSION but this installation is $INSTALLED_VERSION." >&2
      echo "Refusing update: apply the package meant for the installed version." >&2
      exit 15
    fi
  fi
  cmp="$(version_cmp "$TO_VERSION" "$INSTALLED_VERSION")" \
    || { echo "ERROR INVALID_MANIFEST: unparsable version (to_version=$TO_VERSION installed=$INSTALLED_VERSION)" >&2; exit 17; }
  if [[ "$cmp" != "1" ]]; then
    echo "ERROR DOWNGRADE: package version $TO_VERSION is not newer than installed version $INSTALLED_VERSION." >&2
    echo "Refusing update: downgrades and same-version reinstalls via signed packages are not allowed." >&2
    exit 13
  fi
fi

echo "OK VERIFIED: $PACKAGE_REF $INSTALLED_VERSION -> $TO_VERSION (key $KEY_FINGERPRINT, artifact sha256 $ACTUAL_SHA256, commit $PACKAGE_COMMIT)"
exit 0
