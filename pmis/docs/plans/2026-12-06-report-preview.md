# GAP2-14: report preview before export (2026-12-06)

## Gap
The report builder (filters, columns, order, save, run, schedule) never shows a single row of output before the run. A report is built blind: a wrong filter or a missing column is only discovered after a full export is prepared and downloaded. Benchmark reporting tools (Jira, Monday) show a live preview of the first rows while the report is edited.

## Design (no migration, no contract change, no permission change)
- A Preview section on the report builder runs the current definition on demand: `GET /registers/{key}/records` with the same filter tree the run would carry (encoded `filter` param) and `limit=10`. This is the exact call the register screen makes, so view rights stay register read and nothing is widened.
- The table shows the columns the builder chose, in their order; values come from the record (`site_code`/`region` from the record header, everything else from `data`). Empty values render as `—`, booleans as Yes/No, EN/AR labels from the part columns.
- The count line reports how many records match the filters (the list door's `counts.filtered`), so a filter that matches nothing is caught before scheduling a nightly empty export.
- Each click refetches against the current filters; nothing is stored, nothing is created by a timer.

## Tests
- `pages/ReportBuilder.test.tsx`: preview lists the first rows of the register with the chosen columns (seeded permit shows its type, at most 10 rows); an unchecked column leaves the preview table; existing save/run/schedule tests, i18n guards and eslint pass.

## Data reset
No new table.
