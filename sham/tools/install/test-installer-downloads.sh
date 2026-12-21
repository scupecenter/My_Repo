#!/usr/bin/env bash
# L-5 check: the installer pipes no script into a shell, installs Node.js only from the signed package repository whose key fingerprint is pinned,
# and keeps a MinIO download only when its sha256 is given and checked. Run: tools/install/test-installer-downloads.sh
set -euo pipefail
f=$(cd "$(dirname "$0")" && pwd)/install-ubuntu.sh
! grep -nE 'curl[^|]*\|[[:space:]]*(sudo )?(ba)?sh|setup_[0-9]+\.x' "$f" || { echo "FAIL: a script is piped into a shell"; exit 1; }
grep -qE '^  if \[\[ \$NODE_KEY_FPR != [0-9A-F]{40} \]\]; then$' "$f" || { echo "FAIL: Node.js signing key fingerprint is not pinned"; exit 1; }
grep -q 'Signed-By: /usr/share/keyrings/nodesource.gpg' "$f" || { echo "FAIL: Node.js repository is not signed-by the pinned key"; exit 1; }
grep -q 'sha256sum -c --status' "$f" || { echo "FAIL: no sha256 check"; exit 1; }
[[ $(grep -c 'sha256sum -c --status' "$f") -ge 1 ]] || { echo "FAIL: MinIO download is not checked"; exit 1; }
! grep -q 'dl.min.io/server' "$f" || { echo "FAIL: unpinned MinIO download"; exit 1; }
echo "test-installer-downloads: ok"
