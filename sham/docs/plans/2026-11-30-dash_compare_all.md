# Dashboard Compare with, one period (DB-P10)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

- `cmpChip` renders the existing `ChangeChip` beside the milestone tiles, On-Air, Final Closure, the sites total and the blocked gates, from the earlier response already read for N-066.
- The remembered period is applied once when the page opens without `cmp`.
- No new request, no new endpoint.
- Migration 1074: ui.features section `dash_compare_all`. Settings > Screens > Dashboard.
- Tests: dashboardCompareAll.test.tsx, dashboard.test.tsx, ui-features.test.ts, Playwright dash-compare-all.spec.ts.
