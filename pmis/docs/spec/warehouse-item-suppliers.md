# Suppliers per warehouse item (WH-10)

Migration 1541 (mirror `db/sql/1541_wh_item_suppliers.sql`), API 0.15.1541. Additive. Owner decision (relayed 2026-12-01): a preferred supplier per item plus an optional list.

## Built
- Table `warehouse_item_suppliers` (item, supplier party, `is_preferred`). At most one preferred per item (partial unique index). Only active parties of type supplier. KEEP in the data reset (patched in place).
- `admin_save_item_supplier(item, party, state, reason)`: state `listed`, `preferred` (the old preferred one stays listed) or `removed`. System Admin or a delegate of warehouse.items.edit for all regions, a reason, audited (`wh_item_supplier_save`, `wh_item_supplier_remove`).
- `GET /warehouse/items/{id}/suppliers` (preferred first), `PUT /warehouse/items/{id}/suppliers/{party}`. Warehouse > Items: a Suppliers button per item (admins), EN/AR with hover hints. The picker is the supplier list of the RMA form (1517).

## Grant block (for the owner's approval)
One new function `admin_save_item_supplier(uuid,uuid,text,text)`, EXECUTE for pmis_app only: same settings door and role as `admin_save_reorder_limit`. Table: SELECT for pmis_app, writes pmis_definer only. Marked in the migration.

## Depends on
Stacked on #1586 (the supplier picker `GET /warehouse/rma/suppliers`). The draft purchase request names the preferred supplier in the last WH-10 step.

## Not run
SQL and the DB test need Postgres and were not run locally.
