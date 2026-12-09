# Dashboard Compare with, one period (DB-P10)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

## Done (verified 2026-12-09)

- `cmpChip` renders the existing `ChangeChip` beside the milestone tiles, On-Air, Final Closure, the sites total and the blocked gates, from the earlier response already read for N-066.
- The remembered period is applied once when the page opens without `cmp`.
- No new request, no new endpoint.
- Migration 1074: ui.features section `dash_compare_all`. Settings > Screens > Dashboard.
- Tests: dashboardCompareAll.test.tsx, dashboard.test.tsx, ui-features.test.ts, Playwright dash-compare-all.spec.ts.
