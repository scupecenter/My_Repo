# Sparklines (spec, dashboard item 10 of the 20-item list)

Status: built in this PR (no migration, contract 0.15.804). Stacked on the activity calendar PR (item 9).

## Requirement
Sparklines next to key numbers (cards and region rows).

## Definition (agreed with Main before the build; for the owner to review)
- Series: the last 12 weekly points of the overall actual progress (`progress_snapshots.actual_pct`), one for the whole project (next to the project progress number) and one per region (in the region rows).
- Source: real snapshots only. A day with no snapshot has no point; two snapshots on one day: the newest counts. Fewer than two points draw nothing.
- Scope: needs `dashboard.view`; the whole-project series only for a caller with every region (as the Project Status snapshots); region series for the caller's regions.

## What is reused
`progress_snapshots`, the region scope of the Access service and the dashboard controller. Drawn as one inline SVG line (text alternative = the title), so no chart bundle is loaded for the small marks. No card, so no catalogue change and no migration.

## Tests
API: `test/dashboard-sparklines.test.ts`. Web: `pages/dashboardSpark.test.tsx`.
