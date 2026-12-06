# GAP2-12: warehouse stocktake (physical count) (2026-12-06)

## Gap
The warehouse has the item master, derived stock, DN/RN/PL/OPEN/ADJ documents, reorder limits, RMA, dispatch, gate log, demand and quarantine. What it could not do is the periodic physical count: compare the shelf against the book and post the difference. People counted on paper and then typed a manual adjustment document, line by line, with no variance view. Stocktake is a standard warehouse capability in every benchmark (ERP stock modules, ISDP warehouse).

## Design (no migration, no contract change, no permission change)
- New tab Warehouse > Stocktake (`pages/WarehouseStocktake.tsx`). The counter types the actual quantity next to the book quantity (on_hand) per item; the variance shows live. Counting writes nothing.
- Posting creates ONE adjustment document (`POST /warehouse/movements`, record_type `adj`): every row whose count differs becomes one signed line (surplus positive, shortage negative), with the required reason. The document is submitted, reviewed and approved through the existing register-record chain of warehouse movements; the stock posts on approval as today.
- One count covers one scope (central warehouse or one site), because an ADJ belongs to one scope; the scope picker appears when the stock list holds site rows (`wh_create_movement` checks availability per site for negative lines, contract unchanged).
- Rights: the warehouse view reads the stock; posting follows the same rights as a manual ADJ (the server re-checks). Serial-tracked items cannot be adjusted down (server rule, surfaced as the plain register error).
- Settings: nothing new; the tab follows the existing Warehouse screen settings.

## Tests
- `pages/warehouseStocktake.test.tsx`: count two rows (shortage/surplus) + one unchanged, live variance chips, reason required, post sends one pending ADJ with lines [-5, +2] and clears the count; a non-number count is flagged and never posts.
- Mock: `POST /warehouse/movements` accepts `adj` with signed lines (kind adjustment); the lots-sum check no longer rejects negative lines.
- Neighbor warehouse suites + i18n guards + eslint pass.

## Data reset
No new table.
