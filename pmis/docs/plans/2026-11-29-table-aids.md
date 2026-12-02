# Table aids (TA-1 to TA-8)

Web only, no migration, no contract change. One shared mechanism: `TableKit` (prefs per user and per table in the browser, `ColumnMenu`, `HeaderRow`) and its wrapper `StandardTable` (toolbar, header row, rows). Every aid is added to that mechanism, so a table gets it by using the wrapper.

## TA-1 Column chooser in every data table
- `ColumnMenu`: search a column, All, None (pinned columns stay), count of shown columns, drag a column row to reorder (arrow buttons remain for the keyboard), width, density, reset to default. Stored per user and per table (`useTablePrefs`); pinned columns cannot be hidden or moved; hiding a column never changes a field, a permission or the Master export.
- Tables that still render a raw `<table>` move onto `StandardTable` in batches; the count is tracked in the PR bodies (done / remaining of the data tables). Layout tables and settings forms are not data tables and stay as they are.

## Not included
Any permission, visibility or export logic. The later aids (TA-2 to TA-8) are separate PRs.

## Batch 1 (conversion to StandardTable)
JobRuns and Deployments moved onto StandardTable (column chooser, saved per user, export). Testids kept. Converted 2 of about 94 raw tables.

## TA-2 group-by with subtotals
StandardTable: a "Group by" choice over any column (saved per screen on the device), collapsible group headers with the row count and the sum of columns that declare `num`. Applies to every table on StandardTable (JobRuns, Deployments so far; each batch of converted tables gets it for free). Register board/pivot keep their own grouping (not duplicated).

## TA-3 summary row
StandardTable: a summary row under the table with one chosen aggregate (sum, average, min, max, count) per column that declares `num`, saved per screen on the device. Applies to every StandardTable column that declares `num`: JobRuns rows, the warehouse stock balance columns and the movement quantity, and the site dispatch need lines (need, delivered, short). Deployments has no numeric column, so it has none. Columns without numbers have none (reason: nothing to aggregate).
