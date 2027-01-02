# File protection items 1-2 (2026-12-16, carrier #1355)

- ClamAV upload scan ON by default at install (installer, config, Settings), full admin settings
  (host/port/socket, timeout, fail-closed/open, excluded types/sizes, retro-scan batch,
  signature-update rescan, signature-check interval, alerts, retro-scan now).
- A file stored while the scan is off/unconfigured/excluded is `unscanned`, never stamped clean, and
  its download is blocked by default (`malware_unscanned_download=block`, 409 `file_unscanned`; a
  System Admin may allow it; generated exports/thumbnails stay downloadable). Enabling requests a
  retro scan. Each file is stamped with the signature version it was scanned with
  (`scan_signature_version`); a signature update marks files not scanned with it `rescan_due` and
  rescans them. Settings shows scan counts by state and a Scan now action
  (`POST /settings/security-options/rescan`).
- Login-page background passes the same magic-byte guard as the logo (scripted SVG refused,
  client MIME never trusted, canonical MIME stored); form signatures must really be PNG;
  HTML form templates must really be HTML in consistent UTF-8 before sanitising.
