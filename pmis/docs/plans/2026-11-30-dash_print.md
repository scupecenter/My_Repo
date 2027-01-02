# Dashboard print and export (DB-P15)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

- `lib/dashPrint.ts`: `filterSummary`, `cardToCsv`, `saveText`.
- The page writes a print-only line; `printCard` prepends the same line to the card for its print and removes it after.
- `CardToolsHost` shows the CSV button when the option is on and the card holds a table.
- Migration 1076: ui.features section `dash_print`. Settings > Screens > Dashboard.
- Tests: dashPrint.test.ts, cardToolsPrint.test.tsx, dashboard.test.tsx, ui-features.test.ts, Playwright dash-print.spec.ts.
