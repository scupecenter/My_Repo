# Warehouse serial control and valuation (items 8 and 9), migration 1497, contract 0.15.1497

Source: the consolidated proposals of Dec 1 2026 (items 8 and 9). Scope: Warehouse only.

## Item 8, serial control
- `warehouse_serials` already exists and `serial_no` is globally unique (index `warehouse_serials_serial_no_key`), which is stricter than (item, serial). It stays as it is. No new constraint, no new column.
- Status in the words of the serial control, mapped from the stored status (no new vocabulary): In Stock = in stock, Dispatched = issued, Returned = faulty (quarantine), Written Off = scrapped, Returned to Supplier = returned to supplier.
- Per-serial history is read from the movement lines that name the serial (`wh_movement_lines.serials` with `wh_movements`), oldest first, cancelled documents left out. No second history table.
- Link to Tools & Equipment: derived. The current `tools_equipment` record whose Serial No. equals the serial is shown with the serial (equipment number, holder, next due date). No link column and no new grant. An explicit link column would need a write function granted to `pmis_app`; it is left out until the owner approves that grant.
- `GET /warehouse/serials/{serial}` (Warehouse view; the equipment part also needs the Tools & Equipment view, else null). On the Stock tab a lookup box takes a typed or scanned serial.

## Item 9, valuation
- Column `wh_movement_lines.unit_cost` numeric(14,4), optional, never negative. Receipt lines (PL, OPEN) only.
- Setting `warehouse.valuation` = `{"enabled": false}`. Off by default. Guarded like 0294; changed only by `admin_set_wh_valuation` (System Admin, reason, If-Match, audited as `wh_valuation_update`). Read by `wh_valuation_state`. Only these two functions are granted to `pmis_app`; `wh_valuation_on` and `wh_line_cost` are internal.
- While the setting is off a line with a unit cost is refused (`valuation_off`), and no value or cost is shown anywhere.
- `wh_create_movement` stores the cost. Its stored text is patched in place by a marker-guarded replace, so later patches stay.
- Value: weighted average unit cost of the posted costed receipt lines of an item times the stock on hand (`wh_stock_levels`). An item with no costed receipt has no value (a dash, never zero). Shown in the Stock tab (columns and a total) and in the dashboard stock card (a chip and a column).
- Unit cost is typed on the receipt line in the new Stock tab "Receive stock" dialog (PL or OPEN, through `POST /warehouse/movements`, normal review and approval). The line component is built to take more per-line fields.
- Known gap: the repository has no purchase order line model, so the cost cannot be prefilled from a PO line yet. When the procurement register carries order lines, the receipt line can prefill the cost from the line that names the same item, optional and off when absent.
- RLS and grants: no new table. The new column sits on `wh_movement_lines`, which keeps its row security and has no write right for `pmis_app`.

## Not run
No database was available where this was built: the migration, the API and `test/warehouse-valuation.test.ts` were not run. The web test (`warehouseValuation.test.tsx`) and the dashboard stock test pass.

## Stock value per currency (contract 0.15.2783; uses migration 2782, settings review item 19 stage 2c)

- A receipt line's unit cost (above) reads in the item's `cost_currency` (migration 2782); the org base currency when the item has none. The cost is still entered on the receipt line; the item's own `unit_cost` is the catalog cost shown on the item list. The two never write each other: the receipt line records what was actually paid on that receipt, the item field what the item generally costs.
- `GET /warehouse/stock`: with the valuation on and no site filter, each item carries `value_currency` (the resolved currency of its `avg_unit_cost` and `stock_value`), and the `valuation` object carries `by_currency` (a list of {currency, total_value}; null when off, with a site filter, or when nothing is costed). Currencies are summed per currency, never mixed.
- `GET /dashboard/warehouse-stock`: totals and each group carry `stock_value_by_currency` in the same shape instead of a single `stock_value`.
- On screen: the Stock tab total chip lists one amount per currency; the value and average-cost columns name the item's currency; the cost field of the receive form names the selected item's currency (the base until an item is picked).
