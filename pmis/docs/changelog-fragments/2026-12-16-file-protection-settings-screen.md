# File protection items 6-7 — settings screen (2026-12-16)

- Settings > Security > File protection (system administrators; `admin.settings` on the API): every
  sanitising and quarantine setting of migration 12241 (33 keys) with Arabic/English labels and hints,
  range/enum validation on the screen and again at the database door, reason + If-Match + audit on save.
- Wired to `GET`/`PUT /settings/file-protection`; mock handlers mirror the door (unknown keys,
  out-of-range values, missing reason, stale version and non-admins refused).
- Test: `FileProtectionSettings.test.tsx` (defaults, save of a switch/number/choice read back through
  the API, server refusals, non-admin refusal, Arabic RTL).
