# E4 table paste, fill down and range copy (migration 99983)

The wide table (the merged TanStack table engine, no second engine) gains a cell range (click, Shift+click),
copy of the range, fill down (Ctrl+D) and paste of a spreadsheet range with a per-cell preview: accepted cells
are saved one at a time through the screen's existing one-cell edit, so its rights, locks, version check and
audit apply, and a refusal stops the batch naming the cell. Pasted and filled values use the one cell-cleaning
source (`apps/api/src/templates/cell-clean.ts`, byte-identical web copy `apps/web/src/lib/cellClean.ts`, checked
in CI): Arabic digits, thousands commas, many date writings, yes/no words and list-label variants, with the
nearest list values shown for a value that matches nothing; register tables also apply the field's own register
rules in the preview. The Display option `rangeedit` turns range editing off, and the new organization default
`pastemax` (Settings > Display, 10 to 5000, default 500, migration 99983 on the existing `table.display`
setting, same rights, reason, If-Match and audit) caps how many cells one paste or fill down may write. No new
table, grant, role or permission. Rebuilt from #1993, which stays open.
