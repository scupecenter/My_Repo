#!/usr/bin/env bash
# Installs Chromium on the server: the PDF engine of the Report Center (option B). The API starts it headless for one file and it exits; nothing listens.
# Run as root (or with sudo) on the host that runs the API. Afterwards restart the API. Set PDF_CHROMIUM_PATH in the API environment only if the binary
# is not at /usr/bin/chromium, /usr/bin/chromium-browser or /usr/bin/google-chrome. Set PDF_CHROMIUM_NO_SANDBOX=1 only if the API runs as root.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run as root (or with sudo): Chromium and the Arabic fonts are system packages." >&2; exit 1; }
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
# Prove the engine actually renders Arabic, not only that a binary and a font exist (a snap-confined
# chromium-browser can pass both and still fail every report). One headless render, throw-away profile.
SMOKE=$(mktemp -d); trap 'rm -rf "$SMOKE"' EXIT
printf '<!doctype html><meta charset="utf-8"><h1>\xd8\xa7\xd8\xae\xd8\xaa\xd8\xa8\xd8\xa7\xd8\xb1 PDF</h1>' > "$SMOKE/in.html"
# --no-sandbox here only: this script runs as root and Chromium refuses its sandbox as root. The API
# service user keeps the sandbox (PDF_CHROMIUM_NO_SANDBOX stays 0 unless the operator set it).
HOME="$SMOKE" "$BIN" --headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage --no-first-run --hide-scrollbars \
  --user-data-dir="$SMOKE/profile" --print-to-pdf="$SMOKE/out.pdf" "file://$SMOKE/in.html" >/dev/null 2>&1 \
  || { echo "Chromium is installed but cannot render a PDF headless; PDF export would fail. Check the binary at $BIN (a snap build needs its confinement fixed, or set PDF_CHROMIUM_PATH to a working binary)." >&2; exit 1; }
head -c 4 "$SMOKE/out.pdf" | grep -q '%PDF' || { echo "Chromium rendered no PDF; PDF export would fail." >&2; exit 1; }
echo "PDF engine ready: $BIN (Arabic render verified)"
