# Warehouse landed cost

Contract 0.15.3580, migration 3580. Stacked on P1 (#1952), P2 + P3 (#1956) and P4 (#1958). Nothing was run against a database. Type-check not verified locally; CI is the gate.

## Why
Freight, customs, insurance and other costs of a shipment belong in the unit cost of the items it brought. Today the only price is the order price. The costs are linked to the shipment, the order, the receipt lines and the invoices, so nothing stands alone.

## What it does
- Setting `warehouse.landed_cost` {enabled (false), method (value, qty or weight), kinds (freight, customs, insurance, other), currency (LYD)}. Changed only by `admin_set_wh_landed` (System Admin, reason, If-Match, audited). Off: no cost line can be saved and nothing is recomputed. Stored values stay.
- Cost lines of a shipment (`wh_shipment_costs`): kind, amount, optional invoice link, note, date. Costs belong to the parent receipt; a part has none of its own.
- Allocation (derived, `wh_landed_apply`): the total is spread over the receipt lines of the parent and all its parts by value (qty x order unit price), quantity, or weight (qty x item unit weight). Each line stores `landed_alloc` and `landed_unit_cost` = (qty x price + alloc) / qty.
- Base price: the Contract Quantities line of the receipt's order for that item (same source as the 3-way match). No price, or no weight under the weight method, shows the line as incomplete. There is no silent fallback.
- Manual override per line (`landed_override`): wins for the landed unit cost, is kept by every recompute, empty clears it.
- Links: `wh_landed_view` lists the cost lines, the lines, and the invoices of the same order as candidates for the invoice link of a cost.
- Web: Settings > Columns > Warehouse: card with the switch, method, kinds, currency; when on, a shipment picker with cost lines, lines table, override and recompute. Stacked on a phone. EN + AR.
- API: `GET/PUT /warehouse/inbound/landed-cost-settings`, `GET .../shipments/{id}/landed-cost`, `PUT .../shipments/{id}/costs`, `POST .../costs/recompute`, `PUT .../lines/{id}/landed-override`, `PUT /warehouse/items/{id}/weight`.

## Posting into stock value, item cost and the BOQ / finance views
- Setting `post_valuation` (off by default, needs landed cost on). Derived readers only, nothing stored twice, so there is no second copy to drift.
- Unit cost of a line = manual override, else derived landed unit cost, else the order price. Item cost (`wh_item_cost`) is the quantity weighted average over the posted receipt lines of the item. A line with no cost is counted as `no_cost_lines`, never guessed.
- `wh_stock_valuation` (GET /warehouse/inbound/stock-valuation): on hand x item cost. Posting off: value uses the order price, the landed cost is shown beside it. Posting on: value uses the landed cost.
- `wh_landed_finance` (GET /warehouse/inbound/landed-finance): with order_id, per BOQ line contract qty and price, received qty, average landed unit cost and the difference; costs by kind, how much is linked to an invoice, the invoices with linked costs. Without order_id, the orders that have shipment costs with costs total and invoiced.
- Web: stock value table and orders/BOQ finance panel in the same Settings card, shown while landed cost is on.

## New objects (need the owner's yes)
- Table `wh_shipment_costs` with row security (select follows the visible shipment, seed write, backstop trigger), owned by pmis_definer, SELECT only for pmis_app.
- Columns `wh_movement_lines.landed_alloc, landed_unit_cost, landed_override, landed_at` and `warehouse_items.unit_weight_kg`.
- EXECUTE for pmis_app on the admin_* doors and the readers (admin_set_* convention). No new role, no permission key. Writers use the existing rights: settings edit (setting), warehouse edit (costs, override), warehouse_items edit (weight).

## Not in this PR
- Posting the landed cost into stock valuation or the BOQ is a follow-up. The value is stored and readable.
- Invoices carry no item lines, so the link is per shipment cost, not per line.
