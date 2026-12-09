# Dashboard number format (DB-P12)

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

- `lib/dashFormat.ts` holds the format (grouping, digit style) and `fmtNum` / `fmtPct`; `dashboardBits.num` and `pct` call them, so every card that already used them follows the setting.
- The Dashboard page reads the saved setting and sets the format before rendering its cards.
- Raw `toFixed` figures on the page (phase table, weights, health score, S-curve index, finance summary) now go through the same formatter.
- Migration 1071: ui.features section `dash_number_format`. Settings > Screens > Dashboard.
- Tests: dashFormat.test.ts, ui-features.test.ts, browser spec dash-number-format.spec.ts.

## Done (verified 2026-12-09)

- lib/dashFormat.ts
- migration 1071_dash_number_format
- e2e/dash-number-format.spec.ts
