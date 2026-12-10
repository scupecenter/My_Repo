# Table features: conditional formatting, summary row, group by, export selected, copy as table

Settings > Interface > Table features has one switch for each (all on by default; migration 1108, section `table_features` of `ui.features`).

- **Small tables** (`StandardTable`: the Warehouse tabs and the site page tabs): rules from the Layout panel colour a cell or row; a Group by list (columns marked groupable) puts group header rows with counts; a summary row sums the numeric columns (movement quantity, stock levels) for the selected rows, or all shown rows when none is selected; a checkbox column picks rows; Export selected rows (CSV) and Copy as table (HTML and plain text) use the selected rows, or all shown rows for copy when none is selected.
- **Sites** (Site Master list): conditional formatting on the Site Master columns (rules kept in the table preferences of that view); Export selected rows and Copy as table in the bulk bar, for the list views.
- **Daily Plan**: conditional formatting, a summary row (sites, planned, actual) and region group header rows when more than one region shows.

Not applicable, with reason:
- Group by and summary row on Sites: the list is server paged and virtual; totals or groups of the loaded rows only would mislead. Site Master has server summaries already.
- Cell history: Warehouse items and Site Master already have a History dialog per record; the other tables have no field history endpoint.
- Export selected and Copy as table on Daily Plan: Export and Copy for email already cover the plan (with the active filters).
