#!/usr/bin/env bash
# Tests for verify-update-package.sh (and the vendor signing scripts).
# Generates throwaway Ed25519 keys in a temp directory — no real key is
# used, nothing outside the temp directory is touched, and the temp
# directory is removed on exit. Run from anywhere:
#   bash pmis/tools/install/test-verify-update-package.sh
# Exit 0 = every case behaved as expected.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VERIFY="$SCRIPT_DIR/verify-update-package.sh"
VENDOR_DIR="$SCRIPT_DIR/../vendor"
GENERATE="$VENDOR_DIR/generate-update-key.sh"
SIGN="$VENDOR_DIR/sign-update-package.sh"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
PASS=0 FAIL=0

# expect <name> <wanted-exit> <wanted-substring> <command...>
expect() {
  local name="$1" want_rc="$2" want_text="$3"; shift 3
  local out rc
  out="$("$@" 2>&1)"; rc=$?
  if [[ "$rc" == "$want_rc" && "$out" == *"$want_text"* ]]; then
    echo "PASS: $name (exit $rc)"
    PASS=$((PASS + 1))
  else
    echo "FAIL: $name — wanted exit $want_rc containing '$want_text', got exit $rc:"
    echo "$out" | sed 's/^/      /'
    FAIL=$((FAIL + 1))
  fi
}

# --- throwaway vendor key + a signed 1.3.0 -> 1.4.0 package ------------------
bash "$GENERATE" --out-dir "$TMP/vendor" >/dev/null \
  || { echo "FAIL: generate-update-key.sh"; exit 1; }
PRIV="$TMP/vendor/sham-update-signing-key.pem"
PUB="$TMP/vendor/sham-update-signing-key.pub"
[[ "$(stat -c %a "$PRIV")" == "600" ]] \
  && { echo "PASS: private key mode 600"; PASS=$((PASS + 1)); } \
  || { echo "FAIL: private key mode is $(stat -c %a "$PRIV"), want 600"; FAIL=$((FAIL + 1)); }

mkdir -p "$TMP/build"
printf 'fake release artifact 1.4.0\n' > "$TMP/build/sham-pmis-1.4.0.tar.gz"
bash "$SIGN" --private-key "$PRIV" \
  --artifact "$TMP/build/sham-pmis-1.4.0.tar.gz" \
  --package-ref sham-pmis-1.4.0.tar.gz \
  --from-version 1.3.0 --to-version 1.4.0 \
  --commit 0123456789abcdef0123456789abcdef01234567 \
  --out-dir "$TMP/pkg" >/dev/null \
  || { echo "FAIL: sign-update-package.sh"; exit 1; }

verify() { bash "$VERIFY" --package "$1" --installed-version "$2" --public-key "$3"; }

# --- happy path ---------------------------------------------------------------
expect "valid signed package verifies" 0 "OK VERIFIED" \
  verify "$TMP/pkg" 1.3.0 "$PUB"
expect "installed version via environment" 0 "OK VERIFIED" \
  env SHAM_INSTALLED_VERSION=1.3.0 bash "$VERIFY" --package "$TMP/pkg" --public-key "$PUB"

# --- unsigned -----------------------------------------------------------------
cp -r "$TMP/pkg" "$TMP/pkg-unsigned"; rm "$TMP/pkg-unsigned/manifest.json.sig"
expect "unsigned package refused" 10 "UNSIGNED" \
  verify "$TMP/pkg-unsigned" 1.3.0 "$PUB"

# --- tampered manifest (version edited after signing) -------------------------
cp -r "$TMP/pkg" "$TMP/pkg-tampered"
sed -i 's/"to_version": "1.4.0"/"to_version": "9.9.9"/' "$TMP/pkg-tampered/manifest.json"
expect "tampered manifest refused" 11 "TAMPERED_SIGNATURE" \
  verify "$TMP/pkg-tampered" 1.3.0 "$PUB"

# --- wrong key (package signed by key A, installation trusts key B) -----------
bash "$GENERATE" --out-dir "$TMP/other-vendor" >/dev/null
expect "wrong trusted key refused" 12 "WRONG_KEY" \
  verify "$TMP/pkg" 1.3.0 "$TMP/other-vendor/sham-update-signing-key.pub"

# --- checksum mismatch (artifact altered after signing) -----------------------
cp -r "$TMP/pkg" "$TMP/pkg-badsum"
printf 'tampered\n' >> "$TMP/pkg-badsum/sham-pmis-1.4.0.tar.gz"
expect "checksum mismatch refused" 14 "CHECKSUM_MISMATCH" \
  verify "$TMP/pkg-badsum" 1.3.0 "$PUB"

# --- downgrade / same version --------------------------------------------------
printf 'old artifact\n' > "$TMP/build/sham-pmis-1.2.0.tar.gz"
bash "$SIGN" --private-key "$PRIV" \
  --artifact "$TMP/build/sham-pmis-1.2.0.tar.gz" \
  --package-ref sham-pmis-1.2.0.tar.gz \
  --to-version 1.2.0 --commit fedcba9876543210fedcba9876543210fedcba98 --out-dir "$TMP/pkg-old" >/dev/null
expect "downgrade refused" 13 "DOWNGRADE" \
  verify "$TMP/pkg-old" 1.3.0 "$PUB"
expect "same version refused" 13 "DOWNGRADE" \
  verify "$TMP/pkg-old" 1.2.0 "$PUB"

# --- from_version mismatch ------------------------------------------------------
expect "from_version mismatch refused" 15 "FROM_VERSION_MISMATCH" \
  verify "$TMP/pkg" 1.2.0 "$PUB"

# --- placeholder / missing embedded key, require-signed default ON -------------
expect "placeholder key refused by default" 16 "PLACEHOLDER_KEY" \
  bash "$VERIFY" --package "$TMP/pkg" --installed-version 1.3.0 \
    --public-key "$SCRIPT_DIR/trusted-update-key.pub"
expect "missing key refused by default" 16 "MISSING_KEY" \
  bash "$VERIFY" --package "$TMP/pkg" --installed-version 1.3.0 \
    --public-key "$TMP/does-not-exist.pub"
expect "placeholder key with explicit opt-out warns, does not verify" 0 "NOT trusted" \
  env SHAM_REQUIRE_SIGNED_UPDATES=0 bash "$VERIFY" --package "$TMP/pkg" \
    --installed-version 1.3.0 --public-key "$SCRIPT_DIR/trusted-update-key.pub"

# --- unknown installed version while signed updates required -------------------
expect "unknown installed version refused" 19 "MISSING_INSTALLED_VERSION" \
  env -u SHAM_INSTALLED_VERSION bash "$VERIFY" --package "$TMP/pkg" --public-key "$PUB"

# --- commit binding: a package without a valid commit is refused --------------
expect "signing without a commit refused" 2 "commit" \
  bash "$SIGN" --private-key "$PRIV" --artifact "$TMP/build/sham-pmis-1.4.0.tar.gz" \
    --package-ref sham-pmis-1.4.0.tar.gz --to-version 1.4.0 --out-dir "$TMP/pkg-nocommit"
cp -r "$TMP/pkg" "$TMP/pkg-badcommit"
sed -i 's/"commit": "[0-9a-f]*"/"commit": "abc"/' "$TMP/pkg-badcommit/manifest.json"
expect "invalid commit in manifest refused" 17 "INVALID_MANIFEST" \
  verify "$TMP/pkg-badcommit" 1.3.0 "$PUB"

echo
echo "test-verify-update-package: $PASS passed, $FAIL failed"
[[ "$FAIL" == "0" ]]
