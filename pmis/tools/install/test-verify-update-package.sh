#!/usr/bin/env bash
# Tests for verify-update-package.sh (and the vendor signing scripts).
# Generates throwaway Ed25519 keys in a temp directory — no real key is
# used, nothing outside the temp directory is touched, and the temp
# directory is removed on exit. Run from anywhere:
#   bash pmis/tools/install/test-verify-update-package.sh
# Exit 0 = every case behaved as expected.
#
# The verifier is exercised through its explicit test mode
# (SHAM_VERIFY_TEST_MODE=1 + --test-public-key) because the vendor key
# embedded at packaging beside the verifier is the only trust root on the
# install path and is absent or still the release placeholder in the repo.
# The cases below also prove that test mode,
# environment overrides and opt-outs can never reach an install: update.sh
# refuses them, and a test verification cannot produce a verified commit.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VERIFY="$SCRIPT_DIR/verify-update-package.sh"
UPDATE="$SCRIPT_DIR/update.sh"
VENDOR_DIR="$SCRIPT_DIR/../vendor"
GENERATE="$VENDOR_DIR/generate-update-key.sh"
SIGN="$VENDOR_DIR/sign-update-package.sh"
SIGN_LICENSE="$VENDOR_DIR/sign-license.mjs"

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

# check <name> <command...>: passes when the command succeeds.
check() {
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then
    echo "PASS: $name"; PASS=$((PASS + 1))
  else
    echo "FAIL: $name"; FAIL=$((FAIL + 1))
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
PRIV_HASH_BEFORE="$(sha256sum "$PRIV" | awk '{print $1}')"

mkdir -p "$TMP/build"
printf 'fake release artifact 1.4.0\n' > "$TMP/build/sham-pmis-1.4.0.tar.gz"
bash "$SIGN" --private-key "$PRIV" \
  --artifact "$TMP/build/sham-pmis-1.4.0.tar.gz" \
  --package-ref sham-pmis-1.4.0.tar.gz \
  --from-version 1.3.0 --to-version 1.4.0 \
  --commit 0123456789abcdef0123456789abcdef01234567 \
  --out-dir "$TMP/pkg" >/dev/null \
  || { echo "FAIL: sign-update-package.sh"; exit 1; }

# Test-mode verification against the throwaway key (never an install).
# ARC-21 trust bundle for the throwaway key (public registry only).
python3 - "$PUB" "$TMP/trust-bundle.json" active 2099-01-01T00:00:00Z <<'PYEOF'
import json, sys
pem = open(sys.argv[1]).read()
json.dump({"bundle_version": 1, "keys": [{"key_id": "vendor-test", "public_key_pem": pem,
  "status": sys.argv[3], "not_before": "2020-01-01T00:00:00Z", "expires_at": sys.argv[4]}]}, open(sys.argv[2], "w"))
PYEOF
BUNDLE="$TMP/trust-bundle.json"
verify() { env SHAM_VERIFY_TEST_MODE=1 bash "$VERIFY" --package "$1" --installed-version "$2" --test-public-key "$3" --test-trust-bundle "$BUNDLE"; }

# --- happy path ---------------------------------------------------------------
expect "valid signed package verifies in explicit test mode" 0 "OK VERIFIED (TEST MODE" \
  verify "$TMP/pkg" 1.3.0 "$PUB"
expect "installed version via environment" 0 "OK VERIFIED (TEST MODE" \
  env SHAM_VERIFY_TEST_MODE=1 SHAM_INSTALLED_VERSION=1.3.0 bash "$VERIFY" --package "$TMP/pkg" --test-public-key "$PUB" --test-trust-bundle "$BUNDLE"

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

# --- placeholder / missing embedded key: always refused, no opt-out -----------
expect "absent or placeholder embedded key refused on the install path" 16 "KEY" \
  bash "$VERIFY" --package "$TMP/pkg" --installed-version 1.3.0
printf 'REPLACE_WITH_VENDOR_ED25519_PUBLIC_KEY_PEM\n' > "$TMP/placeholder.pub"
expect "placeholder key refused in test mode too" 16 "PLACEHOLDER_KEY" \
  verify "$TMP/pkg" 1.3.0 "$TMP/placeholder.pub"
expect "missing key refused" 16 "MISSING_KEY" \
  verify "$TMP/pkg" 1.3.0 "$TMP/does-not-exist.pub"
# The old bypass: placeholder + SHAM_REQUIRE_SIGNED_UPDATES=0 exited 0 and
# update.sh then installed. It must now be refused, never verified.
expect "placeholder + SHAM_REQUIRE_SIGNED_UPDATES=0 refused, not verified" 2 "cannot be disabled" \
  env SHAM_REQUIRE_SIGNED_UPDATES=0 bash "$VERIFY" --package "$TMP/pkg" --installed-version 1.3.0
expect "SHAM_REQUIRE_SIGNED_UPDATES=0 refused even for a valid package" 2 "cannot be disabled" \
  env SHAM_VERIFY_TEST_MODE=1 SHAM_REQUIRE_SIGNED_UPDATES=0 bash "$VERIFY" \
    --package "$TMP/pkg" --installed-version 1.3.0 --test-public-key "$PUB" --test-trust-bundle "$BUNDLE"
expect "--require-signed flag refused" 2 "not accepted" \
  bash "$VERIFY" --package "$TMP/pkg" --installed-version 1.3.0 --require-signed 0

# --- trust root cannot be replaced from the environment or a flag -------------
expect "SHAM_TRUSTED_UPDATE_KEY environment override refused" 2 "only trust root" \
  env SHAM_TRUSTED_UPDATE_KEY="$PUB" bash "$VERIFY" --package "$TMP/pkg" --installed-version 1.3.0
expect "--public-key flag refused" 2 "not accepted" \
  bash "$VERIFY" --package "$TMP/pkg" --installed-version 1.3.0 --public-key "$PUB"
expect "--test-public-key without explicit test mode refused" 2 "SHAM_VERIFY_TEST_MODE=1" \
  bash "$VERIFY" --package "$TMP/pkg" --installed-version 1.3.0 --test-public-key "$PUB" --test-trust-bundle "$BUNDLE"
expect "test mode cannot produce a verified commit for an install" 2 "refused in test mode" \
  env SHAM_VERIFY_TEST_MODE=1 bash "$VERIFY" --package "$TMP/pkg" \
    --installed-version 1.3.0 --test-public-key "$PUB" --test-trust-bundle "$BUNDLE" \
    --verified-commit-out "$TMP/verified-commit"
check "no verified-commit file was produced by the test verification" \
  test ! -e "$TMP/verified-commit"

# --- unknown installed version: always refused ---------------------------------
expect "unknown installed version refused" 19 "MISSING_INSTALLED_VERSION" \
  env -u SHAM_INSTALLED_VERSION SHAM_VERIFY_TEST_MODE=1 bash "$VERIFY" \
    --package "$TMP/pkg" --test-public-key "$PUB" --test-trust-bundle "$BUNDLE"

# --- commit binding: a package without a valid commit is refused --------------
expect "signing without a commit refused" 2 "commit" \
  bash "$SIGN" --private-key "$PRIV" --artifact "$TMP/build/sham-pmis-1.4.0.tar.gz" \
    --package-ref sham-pmis-1.4.0.tar.gz --to-version 1.4.0 --out-dir "$TMP/pkg-nocommit"
cp -r "$TMP/pkg" "$TMP/pkg-badcommit"
sed -i 's/"commit": "[0-9a-f]*"/"commit": "abc"/' "$TMP/pkg-badcommit/manifest.json"
expect "invalid commit in manifest refused" 17 "INVALID_MANIFEST" \
  verify "$TMP/pkg-badcommit" 1.3.0 "$PUB"

# --- one strict manifest parser: no duplicate/unknown/traversal meanings ------
cp -r "$TMP/pkg" "$TMP/pkg-dupkey"
sed -i 's/"commit":/"commit": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "commit":/' \
  "$TMP/pkg-dupkey/manifest.json"
expect "manifest with a duplicate key refused" 17 "INVALID_MANIFEST" \
  verify "$TMP/pkg-dupkey" 1.3.0 "$PUB"
cp -r "$TMP/pkg" "$TMP/pkg-unknownfield"
sed -i 's/"commit":/"extra_field": "x", "commit":/' "$TMP/pkg-unknownfield/manifest.json"
expect "manifest with an unknown field refused" 17 "INVALID_MANIFEST" \
  verify "$TMP/pkg-unknownfield" 1.3.0 "$PUB"
cp -r "$TMP/pkg" "$TMP/pkg-traversal"
sed -i 's#"package_ref": "sham-pmis-1.4.0.tar.gz"#"package_ref": "../sham-pmis-1.4.0.tar.gz"#' \
  "$TMP/pkg-traversal/manifest.json"
expect "manifest package_ref with .. refused" 17 "INVALID_MANIFEST" \
  verify "$TMP/pkg-traversal" 1.3.0 "$PUB"

# --- update.sh gate: static proof the bypasses are gone ------------------------
# (update.sh itself needs root and a real installation, so its gate is
# pinned here by content; the verifier behaviour above is exercised live.)
check "update.sh has no plain git pull path" \
  bash -c "! grep -Eq '^[[:space:]]*git pull' '$UPDATE'"
check "update.sh never re-reads the package manifest (no TOCTOU re-parse)" \
  bash -c "! grep -q 'SHAM_UPDATE_PACKAGE/manifest' '$UPDATE'"
check "update.sh takes the commit only from --verified-commit-out" \
  grep -q -- '--verified-commit-out' "$UPDATE"
check "update.sh refuses SHAM_TRUSTED_UPDATE_KEY / opt-out / test mode" \
  bash -c "grep -q 'SHAM_TRUSTED_UPDATE_KEY is not accepted' '$UPDATE' \
        && grep -q 'cannot be disabled' '$UPDATE' \
        && grep -q 'SHAM_VERIFY_TEST_MODE is set' '$UPDATE'"
check "update.sh requires a signed package (no unsigned path)" \
  grep -q 'Refusing unsigned update' "$UPDATE"
check "update.sh still accepts the legacy install.conf before migrate-layout" \
  grep -q '/etc/gsdn-pmis/install.conf' "$UPDATE"
check "update.sh carries legacy answers over verified, without overwriting" \
  bash -c "grep -q 'ensure_install_conf_migrated' '$UPDATE' \
        && grep -q 'legacy file kept' '$UPDATE'"
check "verifier snapshots key/manifest/signature before checking them" \
  bash -c "grep -q 'SNAP_MANIFEST' '$VERIFY' && grep -q 'SNAP_SIGNATURE' '$VERIFY' \
        && grep -q 'SNAP_KEY' '$VERIFY'"

# --- generate-update-key.sh: --key-name traversal and overwrite refusal -------
expect "key name with ../ traversal refused" 2 "bare file name" \
  bash "$GENERATE" --out-dir "$TMP/gen1" --key-name "../evil"
check "traversal key was not written outside --out-dir" test ! -e "$TMP/evil.pem"
expect "key name with a path separator refused" 2 "bare file name" \
  bash "$GENERATE" --out-dir "$TMP/gen2" --key-name "sub/evil"
expect "key name .. refused" 2 "bare file name" \
  bash "$GENERATE" --out-dir "$TMP/gen3" --key-name ".."
expect "key name with a leading dash refused" 2 "bare file name" \
  bash "$GENERATE" --out-dir "$TMP/gen4" --key-name "-evil"
expect "generating over an existing key refused" 1 "refusing to overwrite" \
  bash "$GENERATE" --out-dir "$TMP/vendor"
mkdir -p "$TMP/gen-dangling"
ln -s "$TMP/gen-dangling-target.pem" "$TMP/gen-dangling/k.pem"
expect "dangling symlink key target refused, not followed" 1 "refusing to overwrite" \
  bash "$GENERATE" --out-dir "$TMP/gen-dangling" --key-name k
check "dangling symlink target was not created" test ! -e "$TMP/gen-dangling-target.pem"

# --- sign-update-package.sh: the private key can never enter a package --------
expect "signing the private key itself as artifact refused" 1 "refusing to copy a private key" \
  bash "$SIGN" --private-key "$PRIV" --artifact "$PRIV" \
    --package-ref release.tar.gz --to-version 1.4.0 \
    --commit 0123456789abcdef0123456789abcdef01234567 --out-dir "$TMP/pkg-keyartifact"
cp "$PRIV" "$TMP/build/key-copy.pem"
expect "signing a copy of the private key refused by content" 1 "private-key material" \
  bash "$SIGN" --private-key "$PRIV" --artifact "$TMP/build/key-copy.pem" \
    --package-ref release.tar.gz --to-version 1.4.0 \
    --commit 0123456789abcdef0123456789abcdef01234567 --out-dir "$TMP/pkg-keycopy"
check "refused key-copy package holds no artifact" \
  bash -c "test ! -e '$TMP/pkg-keycopy/release.tar.gz'"
ln "$PRIV" "$TMP/build/key-hardlink.pem"
expect "signing a hard link to the private key refused" 1 "refusing to copy a private key" \
  bash "$SIGN" --private-key "$PRIV" --artifact "$TMP/build/key-hardlink.pem" \
    --package-ref release.tar.gz --to-version 1.4.0 \
    --commit 0123456789abcdef0123456789abcdef01234567 --out-dir "$TMP/pkg-keyhardlink"
expect "package assembled inside the key directory refused" 1 "private key directory" \
  bash "$SIGN" --private-key "$PRIV" --artifact "$TMP/build/sham-pmis-1.4.0.tar.gz" \
    --package-ref sham-pmis-1.4.0.tar.gz --to-version 1.4.0 \
    --commit 0123456789abcdef0123456789abcdef01234567 --out-dir "$TMP/vendor/pkg"
expect "package assembled above the key directory refused" 1 "contains the private key directory" \
  bash "$SIGN" --private-key "$PRIV" --artifact "$TMP/build/sham-pmis-1.4.0.tar.gz" \
    --package-ref sham-pmis-1.4.0.tar.gz --to-version 1.4.0 \
    --commit 0123456789abcdef0123456789abcdef01234567 --out-dir "$TMP"
MANIFEST_HASH_BEFORE="$(sha256sum "$TMP/pkg/manifest.json" | awk '{print $1}')"
expect "signing over an existing package refused" 1 "refusing to overwrite" \
  bash "$SIGN" --private-key "$PRIV" --artifact "$TMP/build/sham-pmis-1.4.0.tar.gz" \
    --package-ref sham-pmis-1.4.0.tar.gz --from-version 1.3.0 --to-version 1.4.0 \
    --commit 0123456789abcdef0123456789abcdef01234567 --out-dir "$TMP/pkg"
check "existing package manifest unchanged after refused re-sign" \
  bash -c "test \"\$(sha256sum '$TMP/pkg/manifest.json' | awk '{print \$1}')\" = '$MANIFEST_HASH_BEFORE'"
expect "package-ref with .. refused by the signer" 2 "path component" \
  bash "$SIGN" --private-key "$PRIV" --artifact "$TMP/build/sham-pmis-1.4.0.tar.gz" \
    --package-ref "a/../sham-pmis-1.4.0.tar.gz" --to-version 1.4.0 \
    --commit 0123456789abcdef0123456789abcdef01234567 --out-dir "$TMP/pkg-ref-traversal"
expect "package-ref naming the manifest refused by the signer" 2 "must not name the manifest" \
  bash "$SIGN" --private-key "$PRIV" --artifact "$TMP/build/sham-pmis-1.4.0.tar.gz" \
    --package-ref manifest.json --to-version 1.4.0 \
    --commit 0123456789abcdef0123456789abcdef01234567 --out-dir "$TMP/pkg-ref-manifest"

# --- sign-license.mjs: --out can never overwrite the key (or anything) --------
if command -v node >/dev/null 2>&1; then
  expect "license signing writes a new --out file" 0 "written to" \
    node "$SIGN_LICENSE" --private-key "$PRIV" --license-id LIC-TEST-1 \
      --issued-to "Test Customer" --out "$TMP/license.json"
  expect "license signing over an existing --out refused" 1 "will not be overwritten" \
    node "$SIGN_LICENSE" --private-key "$PRIV" --license-id LIC-TEST-1 \
      --issued-to "Test Customer" --out "$TMP/license.json"
  expect "license --out naming the private key refused" 1 "never overwrite the key" \
    node "$SIGN_LICENSE" --private-key "$PRIV" --license-id LIC-TEST-1 \
      --issued-to "Test Customer" --out "$PRIV"
  ln -s "$PRIV" "$TMP/key-symlink.pem"
  expect "license --out symlink to the private key refused" 1 "never overwrite the key" \
    node "$SIGN_LICENSE" --private-key "$PRIV" --license-id LIC-TEST-1 \
      --issued-to "Test Customer" --out "$TMP/key-symlink.pem"
  expect "license --out hard link to the private key refused" 1 "never overwrite the key" \
    node "$SIGN_LICENSE" --private-key "$PRIV" --license-id LIC-TEST-1 \
      --issued-to "Test Customer" --out "$TMP/build/key-hardlink.pem"
else
  echo "SKIP: node not available; sign-license.mjs cases not run"
fi
check "private key unchanged after every refused overwrite/copy attempt" \
  bash -c "test \"\$(sha256sum '$PRIV' | awk '{print \$1}')\" = '$PRIV_HASH_BEFORE'"

# --- ARC-21 bundle refusals: empty, revoked, expired, rollback ---------------
printf '{"bundle_version":0,"keys":[]}' > "$TMP/empty-bundle.json"
expect "empty trust bundle refused fail-closed" 16 "EMPTY_BUNDLE" \
  env SHAM_VERIFY_TEST_MODE=1 bash "$VERIFY" --package "$TMP/pkg" --installed-version 1.3.0 --test-public-key "$PUB" --test-trust-bundle "$TMP/empty-bundle.json"
python3 - "$PUB" "$TMP/revoked-bundle.json" revoked 2099-01-01T00:00:00Z <<'PYEOF'
import json, sys
json.dump({"bundle_version": 1, "keys": [{"key_id": "vendor-test", "public_key_pem": open(sys.argv[1]).read(),
  "status": sys.argv[3], "not_before": "2020-01-01T00:00:00Z", "expires_at": sys.argv[4]}]}, open(sys.argv[2], "w"))
PYEOF
expect "revoked bundle key refused" 12 "REVOKED_KEY" \
  env SHAM_VERIFY_TEST_MODE=1 bash "$VERIFY" --package "$TMP/pkg" --installed-version 1.3.0 --test-public-key "$PUB" --test-trust-bundle "$TMP/revoked-bundle.json"
python3 - "$PUB" "$TMP/expired-bundle.json" active 2020-06-01T00:00:00Z <<'PYEOF'
import json, sys
json.dump({"bundle_version": 1, "keys": [{"key_id": "vendor-test", "public_key_pem": open(sys.argv[1]).read(),
  "status": sys.argv[3], "not_before": "2020-01-01T00:00:00Z", "expires_at": sys.argv[4]}]}, open(sys.argv[2], "w"))
PYEOF
expect "expired bundle key refused" 12 "EXPIRED_KEY" \
  env SHAM_VERIFY_TEST_MODE=1 bash "$VERIFY" --package "$TMP/pkg" --installed-version 1.3.0 --test-public-key "$PUB" --test-trust-bundle "$TMP/expired-bundle.json"
expect "bundle rollback refused" 13 "BUNDLE_ROLLBACK" \
  env SHAM_VERIFY_TEST_MODE=1 bash "$VERIFY" --package "$TMP/pkg" --installed-version 1.3.0 --test-public-key "$PUB" --test-trust-bundle "$BUNDLE" --installed-trust-bundle-version 2

echo
echo "test-verify-update-package: $PASS passed, $FAIL failed"
[[ "$FAIL" == "0" ]]
