# contract_boq.warehouse_item_id as a Warehouse item field

Follows the links guard (#2012). `contract_boq.warehouse_item_id` (migration 1130) was a text field holding the warehouse item id, which the finance match compares with the item id of the warehouse receipt lines. The guard flagged it because no link typed it.

The system already has a field type `warehouse_item` (the item picker, the label and the inactive-item check on save). Migration 3730 (additive) switches this one field to that type. Stored values do not change. It switches only when every stored value is empty or an existing item id; otherwise it leaves the field as text and raises a notice. No new table, no new link source, no config row, no grant. Removed from the guard baseline: contract_boq.warehouse_item_id (a field that is not `text` is not an untyped reference).

An earlier version of this PR added a `warehouse_item` table-link source; it is removed because the field type already does the job.
