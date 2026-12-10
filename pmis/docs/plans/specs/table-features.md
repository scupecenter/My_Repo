# Table features rollout (TA-1..8 apply everywhere they fit)

Reused: `lib/condFormat.ts`, `FormatRulesEditor` through the Layout panel (`formatCols`), table preferences `rules`, `ExportCsvButton`, `SelectBox`, `HeaderRow` select props. New shared piece: `copyRowsAsTable` in `TableStandard.tsx`.

- `StdCol` gets `num` (summed, compared as a number) and `group` (can group by).
- Settings: `ui.features.table_features` keys `cond_format`, `summary_row`, `group_by`, `export_selected`, `copy_table`.
- Tests: warehouse table (group, select, export selected, copy), Daily Plan summary row, Sites bulk bar buttons, API section test, settings test.
