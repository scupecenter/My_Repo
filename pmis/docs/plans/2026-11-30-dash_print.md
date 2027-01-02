# Dashboard print and export (DB-P15)

Status (checked against main 2026-12-04): appears built, 6 of 6 identifiers and paths it names exist in the code.

- `lib/dashPrint.ts`: `filterSummary`, `cardToCsv`, `saveText`.
- The page writes a print-only line; `printCard` prepends the same line to the card for its print and removes it after.
- `CardToolsHost` shows the CSV button when the option is on and the card holds a table.
- Migration 1076: ui.features section `dash_print`. Settings > Screens > Dashboard.
- Tests: dashPrint.test.ts, cardToolsPrint.test.tsx, dashboard.test.tsx, ui-features.test.ts, Playwright dash-print.spec.ts.
