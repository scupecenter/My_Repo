# Dashboard default filter (DB-P9)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Status (checked against main 2026-12-04): built, code found: migration 1073, `DefaultFilterBar`, `apps/web/e2e/dash-default-filter.spec.ts`.

- Per-user default in the browser, keyed by user id, limited to the dashboard filter keys; applied once on open when the URL has no filter, reference date or comparison of its own.
- `DefaultFilterBar` next to Reset: Save as my default, Remove my default and the active label (with a Show everything button).
- No server data: the endpoints see the filter as an ordinary request.
- Migration 1073: ui.features section `dash_default_filter`. Settings > Screens > Dashboard.
- Tests: dashboardDefaultFilter.test.tsx, ui-features.test.ts, e2e dash-default-filter.spec.ts.

## Done (verified 2026-12-09)

- Per-user default in the browser, applied once when the URL has no filter: web pages/Dashboard.tsx, dashboardDefaultFilter.test.tsx
- DefaultFilterBar: save, remove, active label with Show everything: web pages/Dashboard.tsx
- No server data for the default: design; no endpoint added
- Migration 1073: ui.features section dash_default_filter: db/sql/1073_dash_default_filter.sql
- Tests: unit, ui-features, e2e: web/e2e/dash-default-filter.spec.ts
