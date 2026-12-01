# Per-store stock (WH-10, step 2 of the stores spec)

Migration 1594 (mirror `db/sql/1594_wh_store_stock.sql`), API 0.15.1594. Additive. Needs the stores table (1540, #1606) and sits on the lots and valuation changes of `wh_create_movement` (1497, 1510, #1579).

## Built
- `wh_movements.store_id` (nullable, references `wh_stores`). Empty means the document names no store: it counts in the central stock as today and shows as "No store" in the per-store view.
- `POST /warehouse/movements` takes an optional `store_id`. The API passes it to `wh_create_movement` as a transaction setting, so the function signature and its grant do not change. The function reads it through `wh_movement_store()`, which refuses an unknown, switched-off or not visible store. `wh_create_movement` is patched in place and idempotently (only the header insert), so the earlier valuation and lots patches stay.
- A line that takes stock out (issue, or negative adjustment) of a document with a store cannot take more than that store holds: a before-insert trigger on `wh_movement_lines` (`insufficient_stock`). The central check stays.
- `wh_store_stock_levels(item, store)`: on hand, reserved and available per item and store, with the rules of `wh_stock_levels` (posted counts, pending issues and negative adjustments reserve, a faulty or damaged return is not stock, a repaired quarantine exit is). Stores outside the caller's regions are left out. `GET /warehouse/stock/stores`.
- Web: Warehouse > Stores shows "Stock per store" with a store filter; the receipt dialog shows a store choice only once a store exists. `StockMovement` gains `store_id` and `store_code`.
- No setting is needed: nothing changes until an admin creates a store.

## Grant block (held for the owner's approval)
One read function: `wh_store_stock_levels(uuid,uuid)`, EXECUTE for pmis_app. The two internal functions (`wh_movement_store`, `wh_line_store_check`) are definer only. No table grant, no permission change.

## Not in this step
Delivery notes and return notes created from the register form do not yet offer a store (only the movements API and the receipt dialog do). Bin per store and the pick list follow in the next steps.

## Not run
SQL and the DB test need Postgres 16 with the full schema and were not run locally. The DB test cannot show the per-store trigger on its own because the central check answers first; it checks the store column, the refusals and the listing.

## Reversal keeps the store
A reversal of a posted delivery or return note (Movements > Reverse) is sent with the store of the posted document, so the stock per store stays right. Delivery and return notes made in the register form carry no lines and no stock, so they have no store; documents with lines are created through POST /warehouse/movements (the receipt dialog and the reversal), which both take a store.
