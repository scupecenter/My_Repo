# Procurement order lines (RULE-59), migration 1630, contract 0.15.1630

Source: the owner answer of Dec 3 2026 (RULE-59): the Receive dialog takes an optional approved Procurement order, and the unit cost of a receipt line is prefilled from the price of the same item on that order (editable).

## Why a table
The repository stores no price on a Procurement record (contract text: no price is stored on a Procurement record), so the prefill source has to be captured first. `order_lines` is new storage: one row per (order, item) with the quantity and the price of one unit, kept by a Procurement edit holder on the order page. It is not a copy of any existing column.

## Database (`db/sql/1245_order_lines.sql`)
- Table `order_lines`: id, order_id (the Procurement record entity id), item_id (references `warehouse_items`), qty numeric(14,3) > 0, unit_cost numeric(14,4) >= 0 (null allowed), version, updated_at, updated_by; unique (order_id, item_id). RLS with the definer policy, grants as 1629: full to the definer, SELECT and UPDATE to `pmis_reset_owner`, EXECUTE only to `pmis_app`; named in the reset plan (KEEP).
- `order_lines_list(uuid)` (STABLE): the lines of an order the caller may see (Procurement view, active region, approved and not cancelled, as 0319).
- `order_lines_save(uuid, jsonb, text)`: Procurement edit in the region; reason required; validates item (422 `unknown_item`), duplicate (`duplicate`), qty > 0 (`not_positive`), unit cost >= 0 (`invalid`); replaces the set in one transaction, kept rows bump their version; audited as `order_lines_save`.

## API
- `GET /registers/procurement/{entity_id}/lines` (Procurement view) and `PUT /registers/procurement/{entity_id}/lines` (Procurement edit, reason, audited). The order itself must be approved and active, else 422 `order_not_active`.

## Web
- The approved order page gains an "Order lines" section: the stored lines (item, quantity, unit cost), and for an edit holder a dialog to replace the set (one line per item, item picker of the warehouse items, reason).
- The Stock tab Receive dialog gains an optional order picker (`GET /registers/warehouse/order-options`). A receipt line whose item is on the named order starts with the order's unit cost (editable, also when the lines load after the item was picked); the receipt posts `procurement_order_id` (0181).

## Not run
No database was available where this was built: the migration and the API handlers were not run against Postgres. The web tests (`warehouseOrderLines.test.tsx`, `warehouseValuation.test.tsx`, `p4c.test.tsx`) pass; `schema.d.ts` is regenerated from the contract.
