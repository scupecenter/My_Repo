#!/usr/bin/env bash
# ARCH46-42 tests: verify passes on a good bundle, fails closed on tamper/missing part,
# and env exports offline npm settings. No network is used.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
b="$tmp/bundle"; mkdir -p "$b/apt" "$b/node" "$b/npm-cache" "$b/bin"
echo deb > "$b/apt/x.deb"; echo node > "$b/node/node.tar.xz"; echo cache > "$b/npm-cache/c"; echo bin > "$b/bin/minio"
echo '{"node":"v24.0.0","arch":"amd64","ubuntu":"noble"}' > "$b/BUNDLE.json"
(cd "$b" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
bash "$here/offline-bundle.sh" verify "$b" >/dev/null && echo "ok: good bundle verifies"
echo tamper >> "$b/bin/minio"
if bash "$here/offline-bundle.sh" verify "$b" >/dev/null 2>&1; then echo "FAIL: tamper accepted"; exit 1; fi
echo "ok: tampered bundle refused"
rm "$b/node/node.tar.xz"
if bash "$here/offline-bundle.sh" verify "$b" >/dev/null 2>&1; then echo "FAIL: missing part accepted"; exit 1; fi
echo "ok: missing part refused"
# env on the (now incomplete) bundle must refuse; on a complete bundle it exports the wiring.
if bash "$here/offline-bundle.sh" env "$b" >/dev/null 2>&1; then echo "FAIL: env accepted an incomplete bundle"; exit 1; fi
echo "ok: env refuses an incomplete bundle"
echo node > "$b/node/node.tar.xz"; printf '%s\n' "$(head -1 "$b/bin/minio")" > "$b/bin/minio.tmp"; mv "$b/bin/minio.tmp" "$b/bin/minio"
(cd "$b" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
env_out="$(bash "$here/offline-bundle.sh" env "$b" 2>/dev/null)"
grep -q "export OFFLINE_BUNDLE=" <<<"$env_out" || { echo "FAIL: env does not export OFFLINE_BUNDLE"; exit 1; }
grep -q "npm_config_offline=true" <<<"$env_out" || { echo "FAIL: env does not export offline npm"; exit 1; }
echo "ok: env exports OFFLINE_BUNDLE and offline npm settings"
grep -q "export OFFLINE_STRICT=1" <<<"$env_out" || { echo "FAIL: env does not export OFFLINE_STRICT"; exit 1; }
# An unlisted file riding along (not fingerprinted) is refused.
echo extra > "$b/bin/extra"
if bash "$here/offline-bundle.sh" verify "$b" >/dev/null 2>&1; then echo "FAIL: unlisted extra file accepted"; exit 1; fi
echo "ok: unlisted extra file refused"; rm "$b/bin/extra"
# BUNDLE.json that does not describe a usable bundle (old Node / no Ubuntu) is refused.
echo '{"node":"v20.0.0","arch":"amd64","ubuntu":"noble"}' > "$b/BUNDLE.json"
(cd "$b" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
if bash "$here/offline-bundle.sh" verify "$b" >/dev/null 2>&1; then echo "FAIL: Node 20 bundle accepted"; exit 1; fi
echo "ok: bundle without Node 24 refused"
echo '{"node":"v24.0.0","arch":"amd64","ubuntu":"noble"}' > "$b/BUNDLE.json"
(cd "$b" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
# A required signature that is missing is refused; the same bundle verifies without the requirement.
if BUNDLE_REQUIRE_SIGNATURE=1 bash "$here/offline-bundle.sh" verify "$b" >/dev/null 2>&1; then echo "FAIL: missing required signature accepted"; exit 1; fi
echo "ok: missing required signature refused"
bash "$here/offline-bundle.sh" verify "$b" >/dev/null && echo "ok: unsigned bundle verifies when no signature is required"
# The installer consumes OFFLINE_BUNDLE on every network step (ARCH46-42 wiring): apt, Node,
# PostgreSQL, npm, MinIO, the sub-installers and the no-network guards.
inst="$here/install-ubuntu.sh"
for needle in 'OFFLINE_BUNDLE' 'offline-bundle.sh" verify' '--no-download' 'npm ci --offline' \
    'node/node.tar.xz' 'bin/minio' "Let's Encrypt needs the network" 'apt_install' 'npm_ci'; do
  grep -qF -- "$needle" "$inst" || { echo "FAIL: install-ubuntu.sh is missing offline wiring: $needle"; exit 1; }
done
if grep -nE '^apt-get (update|install)' "$inst" >/dev/null; then
  echo "FAIL: install-ubuntu.sh still calls apt-get directly (bypasses the bundle)"
  grep -nE '^apt-get (update|install)' "$inst"; exit 1
fi
for sub in install-clamav.sh; do
  grep -q 'OFFLINE_BUNDLE' "$here/$sub" || { echo "FAIL: $sub ignores OFFLINE_BUNDLE"; exit 1; }
done
# Backup has no sub-installer: it is prepared, activated and scheduled only in
# Settings > Backup, and install-ubuntu.sh only places the dormant tools.
for gone in install-file-backup.sh install-db-backup.sh; do
  if [ -e "$here/$gone" ]; then echo "FAIL: $gone is back; backup is Settings-only, no sub-installer"; exit 1; fi
done
echo "ok: installer and sub-installers are wired to the bundle, no direct apt-get left, no backup sub-installer"
echo "offline-bundle tests passed"
