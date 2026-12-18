# Reorder maximum level and suggested order quantity (WH-10, part 1)

Migration 1518 (mirror `db/sql/1518_wh_reorder_max_level.sql`), API 0.15.1518. Additive.

## What
- The reorder limit of an item (0413) gains an optional maximum level. When set, the suggested order quantity is the maximum minus the available stock (never below zero). Without a maximum it stays the reorder quantity. Empty is the default: nothing changes until an admin sets one.
- Shown on Warehouse > Reorder limits (columns Maximum and Suggested order quantity; the field has a hover hint, EN and AR).
- The low-stock alert with the draft purchase request (0631) names the same suggested quantity in its remark (alert_rules_run patched in place, idempotent, anchor check).
- Written only by `admin_save_reorder_max(item, max, reason)`: System Admin or a delegate of warehouse_items.edit for all regions, reason, audited (`warehouse_reorder_max_save`). The maximum cannot be under the level, and the item needs a reorder limit first. Clearing the limit removes the maximum with it. The PUT of the limit calls both functions in one transaction.

## Grants
One new function, `admin_save_reorder_max`, with EXECUTE for pmis_app only: same settings door and role as `admin_save_reorder_limit`. No table grant, no permission change.

## Not in this PR
The vendor on the draft request. `warehouse_region_vendors` holds the WL vendor type of a region (Cambium or Intracom, D58, empty), not a supplier party, so it is not a purchase vendor. Proposed in the WH-10 gaps spec.

## Not run
SQL and the DB test need Postgres and were not run locally.
