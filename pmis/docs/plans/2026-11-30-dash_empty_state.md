# Dashboard empty state (DB-P13)

Status (checked against main 2026-12-04): built, code found: migration 1072, `apps/web/src/api/dashEmptyState.ts`, `apps/web/e2e/dash-empty-state.spec.ts`.

- `na()` in `lib/dashFormat.ts` returns the dash until the setting supplies a word; the Dashboard sets it from the saved setting.
- `Kpi` mutes the figure and adds the hint when it shows the word.
- The zero-sites EmptyState gets a filter-aware title and a Clear filters button when filters are active.
- Migration 1072: ui.features section `dash_empty_state`. Settings > Screens > Dashboard.
- Tests: dashFormat.test.ts, dashboardBits.test.tsx, ui-features.test.ts, Playwright dash-empty-state.spec.ts.
