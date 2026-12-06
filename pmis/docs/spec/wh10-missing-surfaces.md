# WH-10, parts that need a surface that does not exist yet (spec only)

Status: proposal, no code, no migration. Needs the owner's choice on each point. Built so far: max level and suggested order quantity (1518); bin/shelf text is with another builder.

## 1. Pick list (bin location shown on it)
Missing: there is no pick list in the warehouse module. Issues are movements (`wh_movements`, kind issue) with lines; nothing groups them for a picker.
Proposal: a printable "pick list" view of an issue movement (read only, no table): lines ordered by bin text, quantity, unit, item code. Needs the bin column that the other builder is adding. No migration, one GET and one print sheet.

## 2. Per-store stock
Missing: stock is per warehouse item and site/region through `wh_stock_levels`; there is no store entity. "Per item per store" (bin text) and the site reservation both assume stores.
Decision needed: is a "store" a site (existing `sites`), a region, or a new table? Proposal: use the existing warehouse location notion already in `wh_stock_levels` if it has one, else a store is a site. No new table until the owner says.

## 3. Draft purchase request vendor
Done already: the low-stock alert opens a prefilled procurement form (0631) and, since 1518, names the suggested quantity.
Missing: a vendor. `warehouse_region_vendors` is the WL vendor type of a region (Cambium or Intracom, D58, empty), not a supplier. Proposal: add an optional preferred supplier party per item (column on `warehouse_reorder_limits`, picker over supplier parties like the RMA picker in 1517) and put its name in the remark. One column, definer write, same settings door.

## 4. Site reservation ahead of issue
Missing: no reservation concept; available = on hand minus quarantine. Proposal (lower priority): a table `wh_reservations (item, site, qty, needed_on, status)`, written by a definer function with the warehouse create right, subtracted from "available" shown to others, released by the matching issue or by a date. New table with RLS; stock never moves.

## 5. Field note order picker
Missing: the field note (warehouse document) has no order picker. Proposal: an optional task or snag link through `entity-relations` (exists), prefilled unit and last quantity of the item, document type suggested from the task type, site from the nearest-site helper. Web plus one read; no table.

## 6. RMA supplier from order or region vendor
1517 pre-fills the supplier from the last RMA of the item. A fill from the order needs point 3 (preferred supplier) first.

## Questions for the owner
Store = site, region or new table (2); one preferred supplier per item (3); reservations wanted now (4).
