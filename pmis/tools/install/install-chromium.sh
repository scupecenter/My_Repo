#!/usr/bin/env bash
# Sham PMIS: the PDF engine (Chromium) for the Executive Weekly Pack and any
# other PDF export. The API needs no setting for it: PdfService looks for the
# browser at PDF_CHROMIUM_PATH or the usual paths (/usr/bin/chromium,
# /usr/bin/chromium-browser, /usr/bin/google-chrome, /usr/bin/google-chrome-stable),
# and GET /api/v1/health reports pdf ok once one of them is executable.
# Runnable on its own after a git pull:   sudo bash pmis/tools/install/install-chromium.sh
# Running it again changes nothing that is already in place.
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "Run as root: sudo bash $0" >&2; exit 1; }

for p in /usr/bin/chromium /usr/bin/chromium-browser /usr/bin/google-chrome /usr/bin/google-chrome-stable; do
  if [[ -x $p ]]; then echo "Chromium is already installed ($p). Nothing to do."; exit 0; fi
done

echo "==> Installing Chromium (the PDF engine)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
# Debian ships chromium as a package; Ubuntu ships chromium-browser (a transitional package).
if ! apt-get install -y -qq chromium >/dev/null 2>&1; then
  apt-get install -y -qq chromium-browser >/dev/null
fi

for p in /usr/bin/chromium /usr/bin/chromium-browser /usr/bin/google-chrome /usr/bin/google-chrome-stable; do
  if [[ -x $p ]]; then echo "Chromium is installed ($p). The health check reports pdf ok; no restart is needed."; exit 0; fi
done
echo "No Chromium binary was found after the install. Install Google Chrome from https://www.google.com/chrome/ or set PDF_CHROMIUM_PATH to the browser binary." >&2
exit 1
