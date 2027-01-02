#!/usr/bin/env bash
# Installs Chromium on the server: the PDF engine of the Report Center (option B). The API starts it headless for one file and it exits; nothing listens.
# Run as root (or with sudo) on the host that runs the API. Afterwards restart the API. Set PDF_CHROMIUM_PATH in the API environment only if the binary
# is not at /usr/bin/chromium, /usr/bin/chromium-browser or /usr/bin/google-chrome. Set PDF_CHROMIUM_NO_SANDBOX=1 only if the API runs as root.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
if apt-cache show chromium >/dev/null 2>&1; then apt-get install -y -qq chromium; else apt-get install -y -qq chromium-browser; fi
# Arabic reports need an Arabic font: without one the browser prints empty boxes. fonts-noto-core carries Noto Sans Arabic.
apt-get install -y -qq fontconfig fonts-noto-core fonts-noto-ui-core fonts-dejavu-core
fc-cache -f >/dev/null 2>&1 || true
fc-list :lang=ar family | grep -qi 'arabic' || { echo "No Arabic font is installed (expected Noto Sans Arabic from fonts-noto-core)." >&2; exit 1; }
BIN=$(command -v chromium || command -v chromium-browser || true)
[ -n "$BIN" ] || { echo "Chromium was not installed." >&2; exit 1; }
"$BIN" --version
echo "PDF engine ready: $BIN"
