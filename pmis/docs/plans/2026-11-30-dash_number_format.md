# Dashboard number format (DB-P12)

Status (checked against main 2026-12-04): appears built, 4 of 4 identifiers and paths it names exist in the code.

- `lib/dashFormat.ts` holds the format (grouping, digit style) and `fmtNum` / `fmtPct`; `dashboardBits.num` and `pct` call them, so every card that already used them follows the setting.
- The Dashboard page reads the saved setting and sets the format before rendering its cards.
- Raw `toFixed` figures on the page (phase table, weights, health score, S-curve index, finance summary) now go through the same formatter.
- Migration 1071: ui.features section `dash_number_format`. Settings > Screens > Dashboard.
- Tests: dashFormat.test.ts, ui-features.test.ts, Playwright dash-number-format.spec.ts.
