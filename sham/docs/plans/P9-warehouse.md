# P9 Warehouse joins the table standard

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Items, Movements, Stock and Dispatch now render through `StandardTable`: saved views, column chooser, density, export and the shared toolbar. The Gaps tab is unchanged. The five tabs and their test ids are kept.

- `StandardTable` gained optional `views`, `filter` and `rowExpand` props (inline edit panels stay in the table).
- Covered: Warehouse Items, Movements, Stock, Dispatch.
- Excluded: Gaps (a read-only checklist, not a table).
- Layout panel and default view per screen belong to item (d) and (c).

## Done (verified 2026-12-09)

- Items, Movements, Stock and Dispatch render through StandardTable with saved views, the column chooser, density, export and the shared toolbar: apps/web/src/pages/Warehouse.tsx.
- The optional views, filter and rowExpand props on StandardTable: apps/web/src/components/StandardTable.tsx.
- The Gaps tab unchanged and the five tabs with their test ids kept: apps/web/src/pages/Warehouse.tsx.
