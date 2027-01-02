#!/usr/bin/env bash
# PMO/PMIS: verify a vendor-signed update package before it is applied.
#
# Trust model (fail-closed, no opt-out)
#   * The vendor signs update packages OFFLINE with an Ed25519 private key.
#   * The matching PUBLIC key is embedded at packaging beside this script
#     (trusted-update-key.pub with trusted-update-key.fingerprint beside
#     it). That embedded key is the ONLY trust root for this shell gate: no
#     installer script, no environment variable and no command-line flag
#     can replace it, and no setting can disable verification.
#     SHAM_TRUSTED_UPDATE_KEY and SHAM_REQUIRE_SIGNED_UPDATES=0 (or any
#     value other than 1) are refused outright. While the embedded key is
#     absent or still the release placeholder every package is refused
#     (fail-closed). The vendor key entered in Settings > Activation is
#     sealed in the database and governs in-application verification only;
#     it is never written to a server file.
#   * No private key ever exists on a client. This script needs openssl and
#     python3 (one strict JSON parser; there is no fallback parser that
#     could disagree with it).
#
# Test mode (explicit, never reaches an install)
#   --test-public-key K together with SHAM_VERIFY_TEST_MODE=1 verifies
#   against a throwaway key for tests only. The result line is marked
#   "TEST MODE — NOT FOR INSTALL", --verified-commit-out is refused in test
#   mode, and update.sh refuses to run at all when SHAM_VERIFY_TEST_MODE,
#   SHAM_TRUSTED_UPDATE_KEY or a disabling SHAM_REQUIRE_SIGNED_UPDATES is
#   present in its environment.
#
# Package layout (a directory, or the three files passed individually):
#   manifest.json       JSON object, exactly these string fields are read:
#                         package_ref              artifact file name / release ref
#                         from_version             optional; if present and non-empty
#                                                  it must equal the installed version
#                         to_version               version this package installs
#                         artifact_sha256          hex SHA-256 of the artifact file
#                         commit                   full 40-hex git commit the package installs;
#                                                  update.sh refuses a pulled tree whose HEAD differs
#                         signing_key_fingerprint  hex SHA-256 of the DER (SubjectPublicKeyInfo)
#                                                  encoding of the vendor public key
#                       Duplicate keys, unknown fields and non-string values
#                       are refused: the manifest has one meaning only.
#   manifest.json.sig   raw Ed25519 signature (64 bytes) over the exact bytes
#                       of manifest.json
#   <package_ref>       the artifact file (basename of package_ref, inside the package dir)
#
# Single-read pinning: the public key, manifest and signature are each read
# exactly once into a private (mode 700) temporary snapshot, and every check
# below — key, fingerprint, field parsing, signature — runs on that
# snapshot, never on the original paths again. Swapping a file after (or
# during) the read therefore cannot make the parser see one manifest and
# the signature check another. update.sh likewise never re-reads the
# manifest: it takes the commit from --verified-commit-out, which this
# script writes only after every check has passed on the snapshot.
#
# Checks, each with its own message and exit code:
#   16 MISSING_KEY / PLACEHOLDER_KEY  embedded vendor key absent or still
#                                     the release placeholder (always refused)
#   10 UNSIGNED                       manifest or signature file missing/empty
#   17 INVALID_MANIFEST               manifest is not parseable / a required field is absent
#   12 WRONG_KEY                      manifest fingerprint != vendor key fingerprint
#   11 TAMPERED_SIGNATURE             Ed25519 signature does not verify over the manifest
#   18 MISSING_ARTIFACT               artifact file not found
#   14 CHECKSUM_MISMATCH              artifact SHA-256 != manifest artifact_sha256
#   15 FROM_VERSION_MISMATCH          from_version present but != installed version
#   13 DOWNGRADE                      to_version <= installed version
#   19 MISSING_INSTALLED_VERSION      installed version unknown (always refused)
#    2 usage error (including any attempt to override the trust root or to
#      disable verification)
#    0 verified
#
# Usage:
#   verify-update-package.sh --package DIR --installed-version X.Y.Z \
#                            [--verified-commit-out FILE]
#   verify-update-package.sh --manifest M --signature S --artifact A \
#                            --installed-version X.Y.Z
#   SHAM_VERIFY_TEST_MODE=1 verify-update-package.sh --package DIR \
#                            --installed-version X.Y.Z --test-public-key K
#
# Environment:
#   SHAM_INSTALLED_VERSION        installed version if --installed-version is absent
#   SHAM_VERIFY_TEST_MODE         must be exactly 1, and only together with
#                                 --test-public-key; anything else is refused
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PUBLIC_KEY="$SCRIPT_DIR/trusted-update-key.pub"
TEST_PUBLIC_KEY=""
TRUST_BUNDLE="$SCRIPT_DIR/trust-bundle.json"
TEST_TRUST_BUNDLE=""
INSTALLED_BUNDLE_VERSION="${SHAM_INSTALLED_TRUST_BUNDLE_VERSION:-0}"
INSTALLED_VERSION="${SHAM_INSTALLED_VERSION:-}"
PACKAGE_DIR="" MANIFEST="" SIGNATURE="" ARTIFACT="" VERIFIED_COMMIT_OUT=""

usage() { sed -n 's/^# \{0,1\}//p' "$0" | sed -n '/^Usage:/,/^$/p' >&2; }
fail_usage() { echo "ERROR USAGE: $1" >&2; exit 2; }

# --- Trust-root / opt-out overrides are refused, never honoured -------------
if [[ -n "${SHAM_TRUSTED_UPDATE_KEY:-}" ]]; then
  fail_usage "SHAM_TRUSTED_UPDATE_KEY is not accepted: the vendor key embedded at packaging beside this script is the only trust root and cannot be replaced from the environment."
fi
case "${SHAM_REQUIRE_SIGNED_UPDATES:-1}" in
  1) ;;
  *) fail_usage "SHAM_REQUIRE_SIGNED_UPDATES=${SHAM_REQUIRE_SIGNED_UPDATES} is not accepted: signed-update verification is always required and cannot be disabled (fail-closed)." ;;
esac
case "${SHAM_VERIFY_TEST_MODE:-}" in
  ""|1) ;;
  *) fail_usage "SHAM_VERIFY_TEST_MODE must be exactly 1 when set (got: ${SHAM_VERIFY_TEST_MODE})." ;;
esac

while [[ $# -gt 0 ]]; do
  case "$1" in
    --package)             PACKAGE_DIR="${2:-}"; shift 2 ;;
    --manifest)            MANIFEST="${2:-}"; shift 2 ;;
    --signature)           SIGNATURE="${2:-}"; shift 2 ;;
    --artifact)            ARTIFACT="${2:-}"; shift 2 ;;
    --installed-version)   INSTALLED_VERSION="${2:-}"; shift 2 ;;
    --verified-commit-out) VERIFIED_COMMIT_OUT="${2:-}"; shift 2 ;;
    --test-public-key)     TEST_PUBLIC_KEY="${2:-}"; shift 2 ;;
    --test-trust-bundle)   TEST_TRUST_BUNDLE="${2:-}"; shift 2 ;;
    --installed-trust-bundle-version) INSTALLED_BUNDLE_VERSION="${2:-}"; shift 2 ;;
    --public-key|--require-signed)
      fail_usage "$1 is not accepted: the vendor key embedded at packaging beside this script is the only trust root and verification cannot be disabled. For tests use SHAM_VERIFY_TEST_MODE=1 with --test-public-key; test results never reach an install." ;;
    -h|--help)             usage; exit 0 ;;
    *) echo "ERROR USAGE: unknown argument: $1" >&2; usage; exit 2 ;;
  esac
done

TEST_MODE=0
if [[ -n "$TEST_TRUST_BUNDLE" ]]; then
  [[ "${SHAM_VERIFY_TEST_MODE:-}" == "1" ]] \
    || fail_usage "--test-trust-bundle requires the explicit SHAM_VERIFY_TEST_MODE=1; a test bundle can never be substituted on the install path."
  TRUST_BUNDLE="$TEST_TRUST_BUNDLE"
fi
if [[ -n "$TEST_PUBLIC_KEY" ]]; then
  [[ "${SHAM_VERIFY_TEST_MODE:-}" == "1" ]] \
    || fail_usage "--test-public-key requires the explicit SHAM_VERIFY_TEST_MODE=1; a test key can never be substituted on the install path."
  [[ -z "$VERIFIED_COMMIT_OUT" ]] \
    || fail_usage "--verified-commit-out is refused in test mode: a test verification must never produce a commit an install could use."
  TEST_MODE=1
  PUBLIC_KEY="$TEST_PUBLIC_KEY"
elif [[ "${SHAM_VERIFY_TEST_MODE:-}" == "1" ]]; then
  # Test mode declared but no test key: still mark the run as test mode so
  # its result can never be mistaken for an install-grade verification.
  TEST_MODE=1
  [[ -z "$VERIFIED_COMMIT_OUT" ]] \
    || fail_usage "--verified-commit-out is refused in test mode: a test verification must never produce a commit an install could use."
fi

command -v openssl >/dev/null 2>&1 || { echo "ERROR MISSING_OPENSSL: openssl is required to verify update packages" >&2; exit 2; }
command -v python3 >/dev/null 2>&1 || { echo "ERROR MISSING_PYTHON3: python3 is required to parse the update manifest with one strict parser; refusing to fall back to a second parser" >&2; exit 2; }

if [[ -n "$PACKAGE_DIR" ]]; then
  [[ -d "$PACKAGE_DIR" ]] || { echo "ERROR UNSIGNED: update package directory not found: $PACKAGE_DIR" >&2; exit 10; }
  MANIFEST="${MANIFEST:-$PACKAGE_DIR/manifest.json}"
  SIGNATURE="${SIGNATURE:-$PACKAGE_DIR/manifest.json.sig}"
fi
[[ -n "$MANIFEST" && -n "$SIGNATURE" ]] || { echo "ERROR USAGE: pass --package DIR or both --manifest and --signature" >&2; usage; exit 2; }

# --- Private snapshot: every input is read once, then only the copy is used -
SNAP_DIR="$(mktemp -d)" || { echo "ERROR: cannot create a private snapshot directory" >&2; exit 2; }
chmod 700 "$SNAP_DIR"
trap 'rm -rf "$SNAP_DIR"' EXIT
SNAP_KEY="$SNAP_DIR/trusted-key.pub"
SNAP_MANIFEST="$SNAP_DIR/manifest.json"
SNAP_SIGNATURE="$SNAP_DIR/manifest.json.sig"

# snapshot <source> <dest>: one open, one read stream, into the snapshot.
# Returns non-zero when the source cannot be read at all.
snapshot() {
  [[ -f "$1" ]] || return 1
  cat -- "$1" > "$2" 2>/dev/null
}

# --- 1. Embedded vendor key must be real (always; no opt-out) --------------
# The only trust root is the vendor public key embedded at packaging beside
# this script, with its fingerprint beside it. No installer script and no
# environment variable can substitute it; absent or placeholder = refused
# (fail-closed). The Settings-entered key stays sealed in the database and
# is never written to a server file.
key_is_real() { ! grep -qi 'REPLACE' "$1" 2>/dev/null && openssl pkey -pubin -in "$1" -noout >/dev/null 2>&1; }
if [[ $TEST_MODE -eq 0 || -z $TEST_PUBLIC_KEY ]]; then
  embedded_fp="$SCRIPT_DIR/trusted-update-key.fingerprint"
  if [[ ! -f $PUBLIC_KEY ]]; then
    echo "ERROR MISSING_KEY: no vendor public key embedded at packaging beside this script ($PUBLIC_KEY)." >&2
    echo "Refusing update: a package can only verify against the embedded vendor key (fail-closed, no opt-out)." >&2
    exit 16
  fi
  if ! snapshot "$PUBLIC_KEY" "$SNAP_KEY" || ! key_is_real "$SNAP_KEY"; then
    echo "ERROR PLACEHOLDER_KEY: $PUBLIC_KEY is not a valid public key (absent real key or release placeholder)." >&2
    echo "Refusing update: embed the real vendor public key at packaging first (fail-closed, no opt-out)." >&2
    exit 16
  fi
  if [[ ! -f $embedded_fp ]]; then
    echo "ERROR MISSING_KEY: no embedded key fingerprint beside $PUBLIC_KEY ($embedded_fp)." >&2
    exit 16
  fi
  perms=$(stat -c %a "$PUBLIC_KEY" 2>/dev/null || echo 777)
  if (( (8#$perms & 8#022) != 0 )); then
    echo "ERROR WRONG_KEY: vendor key $PUBLIC_KEY is group/other-writable; refusing." >&2; exit 12
  fi
  want_fp=$(tr -d ' \n' < "$embedded_fp")
  got_fp=$(openssl pkey -pubin -in "$SNAP_KEY" -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)
  if [[ $want_fp != "$got_fp" ]]; then
    echo "ERROR WRONG_KEY: vendor key fingerprint does not match $embedded_fp; refusing." >&2; exit 12
  fi
  echo "Using the vendor public key embedded at packaging (fingerprint $got_fp)." >&2
else
  if ! snapshot "$PUBLIC_KEY" "$SNAP_KEY"; then
    echo "ERROR MISSING_KEY: trusted update public key not found: $PUBLIC_KEY" >&2; exit 16
  fi
  if ! key_is_real "$SNAP_KEY"; then
    echo "ERROR PLACEHOLDER_KEY: $PUBLIC_KEY is not a valid public key." >&2; exit 16
  fi
fi

# The vendor key must be Ed25519, the only algorithm this verifier accepts.
key_alg="$(openssl pkey -pubin -in "$SNAP_KEY" -text -noout 2>/dev/null | head -1)"
case "$key_alg" in
  *ED25519*|*Ed25519*) ;;
  *) echo "ERROR WRONG_KEY: vendor key at $PUBLIC_KEY is not an Ed25519 public key ($key_alg)" >&2; exit 12 ;;
esac

# --- 2. Manifest and signature must both be present (unsigned = refused) ----
if ! snapshot "$MANIFEST" "$SNAP_MANIFEST" || [[ ! -s "$SNAP_MANIFEST" ]]; then
  echo "ERROR UNSIGNED: update manifest missing or empty: $MANIFEST" >&2; exit 10
fi
if ! snapshot "$SIGNATURE" "$SNAP_SIGNATURE" || [[ ! -s "$SNAP_SIGNATURE" ]]; then
  echo "ERROR UNSIGNED: update package has no signature file ($SIGNATURE); unsigned updates are refused." >&2; exit 10
fi
# A manifest is a small flat object and an Ed25519 signature is 64 bytes;
# anything else is not a package this verifier will interpret.
manifest_bytes="$(stat -c %s "$SNAP_MANIFEST")"
[[ "$manifest_bytes" -le 65536 ]] \
  || { echo "ERROR INVALID_MANIFEST: manifest is $manifest_bytes bytes; a signed update manifest is a small flat object (max 65536 bytes)" >&2; exit 17; }
signature_bytes="$(stat -c %s "$SNAP_SIGNATURE")"
[[ "$signature_bytes" -eq 64 ]] \
  || { echo "ERROR TAMPERED_SIGNATURE: signature is $signature_bytes bytes; a raw Ed25519 signature is exactly 64 bytes" >&2; exit 11; }

# --- 3. Parse the manifest snapshot once, with one strict parser ------------
# python3 parses the snapshot a single time and emits the six fields
# NUL-separated. Duplicate keys, unknown fields, missing required fields
# and non-string values are all refused, so no second parser (here or in
# update.sh) can ever read a different meaning from the same bytes.
FIELDS_FILE="$SNAP_DIR/fields"
if ! python3 - "$SNAP_MANIFEST" > "$FIELDS_FILE" <<'PY'
import json, sys

KNOWN = ("package_ref", "from_version", "to_version",
         "artifact_sha256", "signing_key_fingerprint", "commit",
         "signing_key_id", "trust_bundle_version")
REQUIRED = tuple(k for k in KNOWN if k not in ("from_version", "signing_key_id", "trust_bundle_version"))

def no_duplicates(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError("duplicate key: %s" % key)
        obj[key] = value
    return obj

try:
    with open(sys.argv[1], "rb") as fh:
        data = json.load(fh, object_pairs_hook=no_duplicates)
except Exception:
    sys.exit(3)
if not isinstance(data, dict):
    sys.exit(3)
if set(data) - set(KNOWN):
    sys.exit(4)
for key in REQUIRED:
    if key not in data:
        sys.exit(5)
values = []
for key in KNOWN:
    value = data.get(key, "")
    if not isinstance(value, str) or "\x00" in value:
        sys.exit(6)
    values.append(value)
sys.stdout.buffer.write(b"\x00".join(v.encode("utf-8") for v in values) + b"\x00")
PY
then
  echo "ERROR INVALID_MANIFEST: $MANIFEST is not a valid JSON object with exactly the signed string fields (duplicate, unknown, missing or non-string fields are refused)" >&2
  exit 17
fi
mapfile -d '' -t FIELDS < "$FIELDS_FILE"
[[ "${#FIELDS[@]}" -eq 8 ]] \
  || { echo "ERROR INVALID_MANIFEST: could not read the six manifest fields from $MANIFEST" >&2; exit 17; }
PACKAGE_REF="${FIELDS[0]}"
FROM_VERSION="${FIELDS[1]}"
TO_VERSION="${FIELDS[2]}"
ARTIFACT_SHA256="${FIELDS[3]}"
MANIFEST_FINGERPRINT="${FIELDS[4]}"
PACKAGE_COMMIT="${FIELDS[5]}"
SIGNING_KEY_ID="${FIELDS[6]}"
MANIFEST_BUNDLE_VERSION="${FIELDS[7]:-0}"

for pair in "package_ref:$PACKAGE_REF" "to_version:$TO_VERSION" \
            "artifact_sha256:$ARTIFACT_SHA256" "signing_key_fingerprint:$MANIFEST_FINGERPRINT" "commit:$PACKAGE_COMMIT"; do
  if [[ -z "${pair#*:}" ]]; then
    echo "ERROR INVALID_MANIFEST: required field '${pair%%:*}' is missing or empty in $MANIFEST" >&2; exit 17
  fi
done

# package_ref names a file inside the package directory: no absolute path,
# no "." or ".." component, and the same safe charset the signer enforces.
if [[ ! "$PACKAGE_REF" =~ ^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$ ]]; then
  echo "ERROR INVALID_MANIFEST: package_ref contains unsupported characters: $PACKAGE_REF" >&2; exit 17
fi
IFS='/' read -r -a REF_PARTS <<< "$PACKAGE_REF"
for part in "${REF_PARTS[@]}"; do
  if [[ -z "$part" || "$part" == "." || "$part" == ".." ]]; then
    echo "ERROR INVALID_MANIFEST: package_ref contains an empty, '.' or '..' path component: $PACKAGE_REF" >&2; exit 17
  fi
done
[[ "$TO_VERSION" =~ ^v?[0-9]+(\.[0-9]+)*(-[A-Za-z0-9.]+)?$ ]] \
  || { echo "ERROR INVALID_MANIFEST: to_version is not a dotted numeric version: $TO_VERSION" >&2; exit 17; }
if [[ -n "$FROM_VERSION" && ! "$FROM_VERSION" =~ ^v?[0-9]+(\.[0-9]+)*(-[A-Za-z0-9.]+)?$ ]]; then
  echo "ERROR INVALID_MANIFEST: from_version is not a dotted numeric version: $FROM_VERSION" >&2; exit 17
fi

normalize_hex() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed 's/^sha256://; s/://g; s/[[:space:]]//g'; }
ARTIFACT_SHA256="$(normalize_hex "$ARTIFACT_SHA256")"
MANIFEST_FINGERPRINT="$(normalize_hex "$MANIFEST_FINGERPRINT")"
[[ "$ARTIFACT_SHA256" =~ ^[0-9a-f]{64}$ ]] || { echo "ERROR INVALID_MANIFEST: artifact_sha256 is not a 64-hex-digit SHA-256" >&2; exit 17; }
[[ "$MANIFEST_FINGERPRINT" =~ ^[0-9a-f]{64}$ ]] || { echo "ERROR INVALID_MANIFEST: signing_key_fingerprint is not a 64-hex-digit SHA-256" >&2; exit 17; }
PACKAGE_COMMIT="$(printf '%s' "$PACKAGE_COMMIT" | tr '[:upper:]' '[:lower:]')"
[[ "$PACKAGE_COMMIT" =~ ^[0-9a-f]{40}$ ]] || { echo "ERROR INVALID_MANIFEST: commit is not a full 40-hex git commit" >&2; exit 17; }

# --- 4. The manifest must name the embedded key (wrong key = refused) -------
KEY_FINGERPRINT="$(openssl pkey -pubin -in "$SNAP_KEY" -outform DER 2>/dev/null | sha256sum | awk '{print $1}')"
if [[ "$MANIFEST_FINGERPRINT" != "$KEY_FINGERPRINT" ]]; then
  echo "ERROR WRONG_KEY: package was signed for key fingerprint $MANIFEST_FINGERPRINT but this installation trusts $KEY_FINGERPRINT." >&2
  echo "Refusing update: the package does not come from the trusted vendor key." >&2
  exit 12
fi

# --- 4b. ARC-21 trust bundle: public registry, fail-closed, anti-rollback ---
# trust-bundle.json next to this script is the only public registry on the
# install path (key_id/public/status active|retired|revoked/not_before/
# expires_at). Empty bundle, REPLACE, revoked/retired/expired/not-yet-valid
# key and bundle rollback are refused. Test bundle only in explicit test mode.
if ! snapshot "$TRUST_BUNDLE" "$SNAP_DIR/trust-bundle.json"; then
  echo "ERROR EMPTY_BUNDLE: trust bundle not found: $TRUST_BUNDLE (fail-closed)" >&2; exit 16
fi
python3 - "$SNAP_DIR/trust-bundle.json" "$KEY_FINGERPRINT" "$SIGNING_KEY_ID" "$MANIFEST_BUNDLE_VERSION" "$INSTALLED_BUNDLE_VERSION" <<'PYEOF'
import json, sys, datetime, hashlib, subprocess, tempfile, os
bundle_path, fingerprint, key_id, manifest_bv, installed_bv = sys.argv[1:6]
try:
    bundle = json.load(open(bundle_path))
    keys = bundle["keys"]; bv = int(bundle["bundle_version"])
except Exception:
    print("ERROR EMPTY_BUNDLE: trust-bundle.json is invalid (fail-closed)", file=sys.stderr); sys.exit(16)
if not keys:
    print("ERROR EMPTY_BUNDLE: trust bundle is empty; production refuses unsigned/unverifiable packages (fail-closed)", file=sys.stderr); sys.exit(16)
if bv < int(installed_bv or 0):
    print("ERROR BUNDLE_ROLLBACK: trust bundle older than installed bundle (anti-rollback)", file=sys.stderr); sys.exit(13)
if int(manifest_bv or 0) > bv:
    print("ERROR BUNDLE_TOO_OLD: package needs a newer trust bundle", file=sys.stderr); sys.exit(16)
now = datetime.datetime.now(datetime.timezone.utc)
def parse(d): return datetime.datetime.fromisoformat(d.replace("Z", "+00:00"))
matched = None
for k in keys:
    pem = k.get("public_key_pem", "")
    if "REPLACE" in pem: continue
    with tempfile.NamedTemporaryFile("w", delete=False) as fh:
        fh.write(pem); tmp = fh.name
    try:
        der = subprocess.run(["openssl", "pkey", "-pubin", "-in", tmp, "-outform", "DER"], capture_output=True).stdout
    finally:
        os.unlink(tmp)
    if hashlib.sha256(der).hexdigest() == fingerprint and (not key_id or k.get("key_id") == key_id):
        matched = k; break
if matched is None:
    print("ERROR WRONG_KEY: signing key is not an active trust-bundle entry (or REPLACE)", file=sys.stderr); sys.exit(12)
if matched.get("status") == "revoked":
    print("ERROR REVOKED_KEY: signing key is revoked", file=sys.stderr); sys.exit(12)
if matched.get("status") != "active":
    print("ERROR RETIRED_KEY: signing key is retired", file=sys.stderr); sys.exit(12)
if now < parse(matched["not_before"]):
    print("ERROR KEY_NOT_YET_VALID: signing key is not yet valid", file=sys.stderr); sys.exit(12)
if now >= parse(matched["expires_at"]):
    print("ERROR EXPIRED_KEY: signing key is expired", file=sys.stderr); sys.exit(12)
PYEOF
bundle_rc=$?
[[ $bundle_rc -eq 0 ]] || exit $bundle_rc

# --- 5. Ed25519 signature over the exact manifest snapshot bytes -------------
if ! openssl pkeyutl -verify -pubin -inkey "$SNAP_KEY" -rawin \
       -in "$SNAP_MANIFEST" -sigfile "$SNAP_SIGNATURE" >/dev/null 2>&1; then
  echo "ERROR TAMPERED_SIGNATURE: Ed25519 signature does not verify over $MANIFEST." >&2
  echo "Refusing update: the manifest was altered after signing, or signed by a different key." >&2
  exit 11
fi

# --- 6. Artifact must exist and match the signed checksum --------------------
if [[ -z "$ARTIFACT" && -n "$PACKAGE_DIR" ]]; then
  ARTIFACT="$PACKAGE_DIR/$(basename "$PACKAGE_REF")"
fi
[[ -n "$ARTIFACT" ]] || { echo "ERROR USAGE: pass --artifact or --package" >&2; exit 2; }
if [[ ! -f "$ARTIFACT" || -L "$ARTIFACT" ]]; then
  echo "ERROR MISSING_ARTIFACT: artifact file not found (or is a symbolic link): $ARTIFACT (package_ref: $PACKAGE_REF)" >&2; exit 18
fi
# One open, one read stream: the hash is over exactly the bytes read here.
ACTUAL_SHA256="$(sha256sum -- "$ARTIFACT" | awk '{print $1}')"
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
  echo "ERROR MISSING_INSTALLED_VERSION: installed version unknown; pass --installed-version or set SHAM_INSTALLED_VERSION so the downgrade guard can run. Refusing (fail-closed)." >&2
  exit 19
fi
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

# Every check passed on the snapshot. Only now may the verified commit be
# handed to the caller, so update.sh installs exactly the commit that was
# verified here and never re-reads (or re-parses) the manifest itself.
if [[ -n "$VERIFIED_COMMIT_OUT" ]]; then
  if ! printf '%s\n' "$PACKAGE_COMMIT" > "$VERIFIED_COMMIT_OUT"; then
    echo "ERROR: cannot write the verified commit to $VERIFIED_COMMIT_OUT; refusing to report success." >&2
    exit 2
  fi
  chmod 600 "$VERIFIED_COMMIT_OUT" 2>/dev/null || true
fi

if [[ "$TEST_MODE" == "1" ]]; then
  echo "OK VERIFIED (TEST MODE — NOT FOR INSTALL): $PACKAGE_REF $INSTALLED_VERSION -> $TO_VERSION (key $KEY_FINGERPRINT, artifact sha256 $ACTUAL_SHA256, commit $PACKAGE_COMMIT)"
else
  echo "OK VERIFIED: $PACKAGE_REF $INSTALLED_VERSION -> $TO_VERSION (key $KEY_FINGERPRINT, artifact sha256 $ACTUAL_SHA256, commit $PACKAGE_COMMIT)"
fi
exit 0
