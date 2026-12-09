# Alerts strip on the Project Status page (FINAL-D3, places, part 2)

Status (checked against main 2026-12-04): built, code found: `apps/web/src/pages/DashboardAlertsStrip.test.tsx`, `apps/web/src/pages/DashboardAlertsStrip.tsx`.

Approved text (decGDASH item 3): one alerts strip over expiries, failed jobs and link health, on all dashboard tabs and every register. Main has it above the PMO, CW and TE tabs (#1248, #1266), and the Project Status section is part of the dashboard page, so it already shows there. The one separate Project Status page is the manual items page (`/dashboard/manual-items`).

## What changes
`DashboardAlertsStrip` (same component, same endpoint, contract 0.15.1070) is rendered under the header of the manual items page. Web only: no endpoint, schema, migration, setting or permission change. Hidden until the answer arrives; hover hints, EN and AR.

## Not changed
Who sees what (expiries by register view regions, failed jobs and link health System Admin only). Security and permission logic.

## Open question (client view)
The read-only client view is not included: failed jobs and link health are admin-only, so it needs its own decision.

## Tests
`alertsStripManualItems.test.tsx`: the strip shows on the page. The existing strip tests still pass.

## Rollout
- Applies to: the manual items page, for every user who can open it, always (read only, no option).
- Does not apply: the client view, My Work, other pages; no data or setting changes.
