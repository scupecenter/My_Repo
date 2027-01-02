# Dashboard alerts strip (FINAL-D3)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

One strip on the dashboard over what the system already watches. Derived and read only: no table, no migration, no new setting.

## Sources
- Expiries: the setting `expiry.radar` (Settings, Alerts). For each register in it, approved current records whose configured date field has passed (expired) or falls within the longest lead time (soon). Rows are limited to the regions the caller may view in that register. Same filters as `expiry_radar_notify`.
- Failed jobs: failed `job_runs` of the last 24 hours, read through `log_job_runs_read`. System Admin only, null for anyone else.
- Link health: declared register links with dangling rows, from `register_link_orphans_json`. System Admin only, null for anyone else.

## API
`GET /dashboard/alerts-strip` (`getDashboardAlertsStrip`, schema `AlertsStrip`, contract 0.15.1070).

## Screen
A card under the dashboard header. Each chip links to its source (the register, the job log, the alert settings). Hover hints on the card and chips. EN and AR. Empty state: nothing needs attention. The card is hidden until the answer arrives.

## Settings
No new setting. The lead times are edited in the existing expiry radar setting; the card links to the alert settings.

## Not covered
Notifications (the radar already writes them), per-user dismissal, and new alert kinds.
