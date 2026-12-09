# Pivot table layout (2026-11-28)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

A layout of every register, next to list, wide, board, feed, map, calendar and chart. Rows by one field, columns by another, each cell a count or the sum of a number field.

- Axes: the approval state, the region (site registers) and every list or yes/no field. Default rows: state. Default columns: the first list field. "None" gives a totals-only column.
- Reads the rows the screen has loaded (same as the chart): no request, nothing the caller cannot already see. A note says how many rows were counted when the view has more.
- A cell, a row total and a split-bar segment (the group summary bar, reused) list the matching rows: the page sets the filter builder's tree and returns to the list, so the result can be saved in a view. More than 12 heads on an axis fold into "Other" (not listable).
- Kept in the URL and in saved views (`pvr`, `pvc`, `pvm`, like the chart's `chx`, `chm`, `chk`).
- No table, migration, permission or contract change. Excluded: export of the pivot (the register export already covers the rows), dashboards.

## Done (verified 2026-12-09)

- Pivot layout of every register next to the other layouts: apps/web/src/lib/pivot.ts, wired in apps/web/src/pages/Register.tsx.
- Axes, defaults, totals-only column and the fold into Other above 12 heads: apps/web/src/lib/pivot.ts and pivot.test.ts.
- Reads only the loaded rows with the counted-rows note: apps/web/src/lib/pivot.ts.
- Cell, row total and summary segment set the filter tree and return to the list: apps/web/src/pages/Register.tsx with registerPivot.test.tsx.
- Kept in the URL and in saved views (pvr, pvc, pvm): apps/web/src/pages/Register.tsx.
