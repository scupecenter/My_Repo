# Dashboard number format (DB-P12)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

- `lib/dashFormat.ts` holds the format (grouping, digit style) and `fmtNum` / `fmtPct`; `dashboardBits.num` and `pct` call them, so every card that already used them follows the setting.
- The Dashboard page reads the saved setting and sets the format before rendering its cards.
- Raw `toFixed` figures on the page (phase table, weights, health score, S-curve index, finance summary) now go through the same formatter.
- Migration 1071: ui.features section `dash_number_format`. Settings > Screens > Dashboard.
- Tests: dashFormat.test.ts, ui-features.test.ts, Playwright dash-number-format.spec.ts.
