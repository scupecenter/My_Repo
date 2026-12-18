# Site reservations (WH-10)

Migration 1542 (mirror `db/sql/1542_wh_reservations.sql`), API 0.15.1542. Additive. Reservations with a release and an expiry.

## Built
- Setting `ui.features` section `wh_reservations` {enabled, default_days}: Settings > Screens > Warehouse. Off by default (EN/AR, hover hints). While off nothing is reserved, counted or shown.
- Table `wh_reservations` (item, site, qty, qty_fulfilled, needed_on, expires_on, status active/released/fulfilled, note). RLS by the region of the site. Written only by `wh_reservation_save`, `wh_reservation_release` and the line trigger.
- `wh_reservation_save`: needs the warehouse create right; refuses more than the free stock (available minus other active reservations). Expiry defaults to needed date (or today) plus `default_days`.
- Expiry is by date: an active row past `expires_on` holds nothing and shows as expired. Nothing runs at night.
- Triggers on `wh_movement_lines` (so `wh_create_movement` and `wh_stock_levels` are not patched): an issue to another site, or a negative adjustment, cannot take what is reserved for other sites; an issue to the reserving site uses its reservation up (fulfilled when empty). A cancelled issue does not give the quantity back: reserve again.
- `GET/POST /warehouse/reservations`, `POST /warehouse/reservations/{id}/release` (a reason). Warehouse > Reservations tab (shown only while the setting is on).

## Grant block
Two new functions, EXECUTE for pmis_app: `wh_reservation_save(uuid,uuid,numeric,date,date,text)` and `wh_reservation_release(uuid,text)`. Same role as `wh_rma_create`; they are not settings-door functions. Table: SELECT for pmis_app, writes pmis_definer only. Marked in the migration.

## Not run
SQL and the DB test need Postgres and were not run locally.
