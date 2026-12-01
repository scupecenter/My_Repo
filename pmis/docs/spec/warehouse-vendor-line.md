# Vendor line on the draft purchase request (WH-10)

Migration 1593 (mirror `db/sql/1593_wh_vendor_line.sql`), API 0.15.1593. Additive, no table, no new function, no grant.

## What
- The low-stock alert rule (`stock_below_reorder`) with "Open a prefilled purchase request" (0631) takes one more optional boolean param, `vendor_line`. Off by default; nothing changes until a System Admin ticks it on the rule (Settings > Alerts > Rules).
- When on, the remark of the prefilled Procurement form ends with `, preferred supplier <name>` if the item has an active preferred supplier (suppliers per item, 1541). An item without a preferred supplier gets no extra text.
- The notification only opens a form. Nothing is created until a person who may create Procurement records submits it.

## Depends on
Stacked on #1612 (suppliers per item, migration 1541). Independent of #1594 (maximum level): the patch anchors are the text 0631 left, so either merge order works.

## Not run
SQL and the DB test need Postgres 16 with the full schema and were not run locally.
