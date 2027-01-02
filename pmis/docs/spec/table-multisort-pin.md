# Tables: multi-sort, arrow keys, pinned rows (N-083)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

- Multi-sort: the column menu of the Site Master grid gains "Then by, ascending/descending". Up to four keys; the header shows the arrow and the rank number. A plain sort item replaces the list, Clear removes that column (or all when it is not in the list). Blanks stay last. Helpers: `lib/multiSort.ts`.
- Arrow keys: when a grid row has the focus, Arrow Up/Down move to the previous/next row (same rule as J/K, never while typing).
- Pin rows: a row marked `data-pinnable` + `data-pin-code` gets "Pin row to top / Unpin row" in its right-click menu. Pinned rows sort first, in the current sort order. The pins live in the open grid only.
- Row height and wrap already exist in Settings > Screens > Tables (Display), size, density and wrap; this item adds no new setting and no API.
- Tests: `components/tableOptions.test.tsx`.

**Switch:** Settings > Screens > Interface > "On this device" > "Table sort and pin options" (`table_options`, on by default, per browser). Off hides Then-sort in the column menu, stops row pinning and the arrow keys between rows; single-column sort stays.
