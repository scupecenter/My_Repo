# One QR code per site

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

A printable QR code in the Site page header; it opens the site page. Component SiteQr, i18n siteqr, print CSS. EN and AR, hover hint and aria-label on the button.

## Connections
Registers: none. Settings, hub D55, gear and quick access, templates, automation: none. Rights: none new (it opens a page the viewer may already open).

## Done (verified 2026-12-09)

- Printable QR code in the Site page header that opens the site page: web components/SiteQr.tsx, pages/Site.tsx
- Ops page: docs/ops/site-qr.md
- EN and AR, hover hint, aria-label, print CSS: SiteQr.tsx
