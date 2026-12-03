# Performance audit of the newer register and warehouse screens (2026-12-03)

Read from main at 846fe35786. Front end and one API read; no migration, no contract change, no permission change.

| Finding | State |
|---|---|
| Register record list (`listRecords`): ids first, row functions for the page only, one pass for both counts, cursor paging, page of 100 | Already fine, no change |
| Related records: database reader capped at 200 per group, paged in the API | Fine |
| `GET /warehouse/demand`: one query per planned site (up to 500, one after the other) | **Fixed here**: one query with a lateral join, same order and same result |
| Warehouse items, stock, movements, dispatch and gate log read one page (100 or 200) and never asked for the next one, so a longer list was cut without a word | **Mitigated here**: a note says the list is cut. **Fixed 2026-12-04** (stacked on this change): the lists read page by page with a "Load more" button, and the item save updates both cache shapes (plain list and paged) in place |
| Finance controls (`match`): reads every contract BOQ, invoice and receipt line in scope, then cuts the output to `finance_scan_max_rows`; uses a correlated NOT EXISTS for the latest version where `is_current` exists | **Not changed** (a limit on the input would change the result). Needs an owner decision and a measured plan |
| Warehouse demand reports `planned_sites` at most 500 with no sign that it was cut | **Fixed 2026-12-04** (stacked on this change): `WarehouseDemand.truncated` (additive, contract 0.15.2446); the screen shows a note when the answer is cut at 500 sites |

Tests: `MoreRowsNote.test.tsx`; the demand test (`warehouse-gate-log.test.ts`) covers the API shape and the flag, and runs in CI only. The 2026-12-04 follow-up adds `warehouseLoadMore.test.tsx` (load more appends the next page; an edit on a loaded page still shows at once; the cut note shows when the demand is truncated).
