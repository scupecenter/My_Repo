# Dashboard empty state (DB-P13)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

- `na()` in `lib/dashFormat.ts` returns the dash until the setting supplies a word; the Dashboard sets it from the saved setting.
- `Kpi` mutes the figure and adds the hint when it shows the word.
- The zero-sites EmptyState gets a filter-aware title and a Clear filters button when filters are active.
- Migration 1072: ui.features section `dash_empty_state`. Settings > Screens > Dashboard.
- Tests: dashFormat.test.ts, dashboardBits.test.tsx, ui-features.test.ts, Playwright dash-empty-state.spec.ts.
