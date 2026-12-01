# Warehouse stores, part 1 (WH-10)

Migration 1540 (mirror `db/sql/1540_wh_stores.sql`), API 0.15.1540. Additive. Owner decision (relayed 2026-12-01): a store is a new table linked to regions, not a reuse of site or region.

## Built in this step
- Table `wh_stores` (code unique ignoring case, names EN/AR, `region_id` required, `is_active`, `version`). RLS: read by region (`app_region_read`). Never deleted, only switched off. KEEP in the data reset (patched in place).
- `admin_save_store`: System Admin or a delegate of warehouse.items.edit for all regions, a reason, audited (`wh_store_create`, `wh_store_update`), If-Match optional on change.
- `GET/POST /warehouse/stores`, `PUT /warehouse/stores/{id}`; Warehouse > Stores tab (EN/AR, hover hints).

## Grant block (for the owner's approval)
One new function `admin_save_store(uuid,text,text,text,integer,boolean,text,integer)`, EXECUTE for pmis_app only: the same settings door and role as `admin_save_reorder_limit`. Table: SELECT for pmis_app, write for pmis_definer only. Marked in the migration.

## Next steps (stacked on this table)
2. Per-store stock: `store_id` on movements (kept null = the region default), carried by `wh_create_movement`. Stacks after the open PRs that patch that function (serial valuation, lots/FEFO, bins).
3. Preferred supplier per item plus an optional supplier list.
4. Reservations of a site (release and expiry).
5. Pick list view (read only) with the bin text.
6. Draft purchase request with the vendor line.

## Not run
SQL and the DB test (`warehouse-logistics.test.ts`) need Postgres and were not run locally.
