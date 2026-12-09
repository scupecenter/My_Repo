# Vendor line on the draft purchase request (WH-10)

Migration 1598 (mirror `db/sql/1598_wh_vendor_line.sql`), API 0.15.1598. Additive, no table, no new function, no grant.

## What
- The low-stock alert rule (`stock_below_reorder`) with "Open a prefilled purchase request" (0631) takes one more optional boolean param, `vendor_line`. Off by default; nothing changes until a System Admin ticks it on the rule (Settings > Alerts > Rules).
- When on, the remark of the prefilled Procurement form ends with one part per region of the item, in region order. A region of the item is a region that holds site quantity of it (`warehouse_site_qty`); the central stock has no region of its own, so this is where the stock sits and is dispatched.
- Each part is `, <region code>: region vendor <WL vendor>` when the region has a vendor in `warehouse_region_vendors` (D58), otherwise `, <region code>: preferred supplier <name>` from the item's active preferred supplier (1541). A region with neither adds nothing. Every part says which source it used.
- An item with no site quantity at all keeps the single part `, preferred supplier <name>` when it has a preferred supplier, otherwise no extra text.
- The notification only opens a form. Nothing is created until a person who may create Procurement records submits it.

## Depends on
Stacked on #1612 (suppliers per item, migration 1541). Independent of #1594 (maximum level): the patch anchors are the text 0631 left, so either merge order works.

## Not run
SQL and the DB test need Postgres 16 with the full schema and were not run locally.
