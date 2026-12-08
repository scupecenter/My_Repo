#!/usr/bin/env bash
# L-5 check: the installer pipes no script into a shell, pins Node.js by version and sha256, and keeps a MinIO download only when its sha256 is given and checked.
# Also checks the two Node sums against the official list when the network is there. Run: tools/install/test-installer-downloads.sh
set -euo pipefail
f=$(cd "$(dirname "$0")" && pwd)/install-ubuntu.sh
! grep -nE 'curl[^|]*\|[[:space:]]*(sudo )?(ba)?sh|setup_[0-9]+\.x' "$f" || { echo "FAIL: a script is piped into a shell"; exit 1; }
grep -q '^  NODE_VERSION=22\.[0-9]*\.[0-9]*$' "$f" || { echo "FAIL: Node version not pinned"; exit 1; }
[[ $(grep -cE '^  NODE_SHA256_(X64|ARM64)=[0-9a-f]{64}$' "$f") == 2 ]] || { echo "FAIL: Node sums not pinned"; exit 1; }
grep -q 'sha256sum -c --status' "$f" || { echo "FAIL: no sha256 check"; exit 1; }
[[ $(grep -c 'sha256sum -c --status' "$f") -ge 2 ]] || { echo "FAIL: MinIO download is not checked"; exit 1; }
! grep -q 'dl.min.io/server' "$f" || { echo "FAIL: unpinned MinIO download"; exit 1; }
v=$(sed -n 's/^  NODE_VERSION=//p' "$f")
if list=$(curl -fsS --max-time 15 "https://nodejs.org/dist/v$v/SHASUMS256.txt" 2>/dev/null); then
  for a in X64:x64 ARM64:arm64; do
    want=$(sed -n "s/^  NODE_SHA256_${a%%:*}=//p" "$f")
    grep -q "^$want  node-v$v-linux-${a##*:}.tar.xz\$" <<<"$list" || { echo "FAIL: ${a%%:*} sum differs from nodejs.org"; exit 1; }
  done
else echo "note: nodejs.org not reachable, sums not compared"; fi
echo "test-installer-downloads: ok"
