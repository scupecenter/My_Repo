# Alerts strip on the hub pages (FINAL-D3, places, part 1)

Approved text (decGDASH item 3): one alerts strip over expiries (permits, certificates, warranty, leases, calibration, training), failed jobs and link health; rollout: all dashboard tabs and every register, none left out. #1248 and #1266 put it on the dashboard, above the PMO, CW and TE tabs. This part puts the same strip on the hub pages.

## What changes
`DashboardAlertsStrip` (same component, same `GET /dashboard/alerts-strip`, contract 0.15.1070) is rendered under the page header of the Data hub, the Finance hub and the Custom registers hub. Web only: no endpoint, schema, migration, setting or permission change. The card is hidden until the answer arrives and keeps its hover hints, EN and AR, and its link to the alert settings.

## Warranty
The warranty kind needs no change here: migration 1137 (Warranty / DLP tracker, on main) already adds `warranty_dlp` (`end_date`, lead 60, 30, 7) to the setting `expiry.radar`, which feeds the strip. Training joins the radar the same way.

## Not changed
Who sees what: expiries follow the register view regions, failed jobs and link health stay System Admin only. Security and permission logic untouched.

## Open question (client view)
The read-only client view is not included. Failed jobs and link health are admin-only, so showing the strip there needs its own decision (at most the expiry chips, scoped by what the client may see).

## Tests
`alertsStripHubs.test.tsx`: the strip shows on each of the three hubs. The existing hub and strip tests still pass.

## Rollout
- Applies to: the Data hub, Finance hub, Custom registers hub, for every user who can open them, always (read only, no option).
- Does not apply: the client view, My Work, any other page; no data or setting changes.
