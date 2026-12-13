# 2026-12-13 — Notification transport migration renumbered 9624 to 9636
**Fixed**
- Migration 9624 is already used on main (prefill from last seed), so the sealed dormant SMTP/VAPID transport store migration is now 9636 (contract 0.15.9636); its mirror, spec, test, HANDOVER, openapi and code comments move together. Number 9636 was verified free on main and in open PR titles. The branch was also refounded on current main, keeping the custom-channel columns beside the eight matrix channels. No behaviour change; everything stays off by default and dormant.
