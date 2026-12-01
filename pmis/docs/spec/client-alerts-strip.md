# Client view: expiry chips of the alerts strip (FINAL-D3, migration 1377, contract 0.15.1377)

Owner decision 2026-12-01: the read-only client view (the guest portal, `client-readonly-portal.md`) may show the alerts strip as a Settings option, off by default. When on it shows expiry chips only.

## Setting
`security.guest_alerts_strip` = `{"enabled": false}`. Edited in Settings > Security > Guest access (existing section). Own save with a reason, If-Match and one audit row `guest_alerts_strip_update`. System Admin or an `admin.settings` delegate.

## Endpoint
`GET /dashboard/client-alerts-strip` (`getClientAlertsStrip`, schema `ClientAlertsStrip`). Returns `{enabled, expiries}`.
- Off: `enabled` false, `expiries` empty. Nothing is read.
- On: the same chips as the dashboard strip, from the same service (setting `expiry.radar`, approved current records, only the registers and regions the caller may view in that register).
- Never failed jobs, link health or team certificates, and no admin items.
- No new role or permission model, no change to grants, no change to the guest route list (the `/dashboard` read prefix already allows the call).

## Screen
The portal draws a short "Expiries" section of chips when `enabled` and there is at least one chip. No control, link or write action. EN and AR.

## Existing behaviour to know
A guest can already call `GET /dashboard/alerts-strip` through the `/dashboard` read prefix and gets only region-scoped expiries (jobs and links are null for a non-admin, team certificates only with the Contractors view). The portal does not call it. The new endpoint is the one the option controls.

## Tests
API: off by default returns nothing; on returns only in-scope rows; a caller outside the region or register sees none of the other rows; no admin items; the write needs admin.settings, a reason, a version and is audited. Web: the Settings option and the portal chips.

## Rollout
Applies to the client portal of guest accounts, only when an admin turns the option on. Does not apply to staff dashboards, My Work or other pages. Off by default.
