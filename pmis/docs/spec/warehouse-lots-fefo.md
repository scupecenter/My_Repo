# Warehouse lots with expiry per lot, first-expiry-first (item 7)

Status: built locally, not pushed. Migration 1510 (number re-scanned at push), mirror `db/sql/1510_warehouse_lots.sql`, contract 0.15.1510.

## What it does
- A receipt line (PL, OPEN) can name lots: lot number, optional expiry date, quantity. A delivery note (DN) line can name the lots that leave.
Status: built locally, not pushed. Migration 3822 (number re-scanned at push), mirror `db/sql/3822_warehouse_lots.sql`, contract 0.15.3822.
- The receipt dialog (PL / OPEN on the stock screen) names the lots of each line while the option is on (lot number, optional expiry date, quantity; they add up to at most the line quantity) and shows no lot fields while it is off. Lots still go in `POST /warehouse/movements`; no other create path changed.
- The stock is also read per lot, the oldest expiry first (a lot without a date last).
- Issue suggests the oldest expiry first: `GET /warehouse/lots/suggest?item_id=&qty=` returns the allocation. It reserves nothing.
- The expiry radar (setting `expiry.radar`, entry `warehouse`) notices lots with stock left, with the same steps, holders and dedupe as for items.

## Off by default
Setting `warehouse.lots` = `{"enabled": false}`, Settings > Registers > Warehouse lots (EN and AR, with a hover hint). Changed only by a System Admin through `admin_set_wh_lots` (reason, step-up, If-Match, audit `wh_lots_update`). While off:
- `wh_create_movement` refuses `lots` (422 `lots_off`), the stock-per-lot read returns no items, the radar skips lots, and the Warehouse screen shows nothing about lots.
- Turning it off keeps recorded lots; they are hidden until it is on again.

## Data
- New table `wh_movement_lots` (line, movement, item, lot_no, expiry_date, qty > 0). Row security: visible when its movement is. No insert, update or delete policy and no write grant: only `wh_create_movement` (definer) writes it. Unique per line on lot number (case-insensitive) and expiry.
- `wh_movement_lines` keeps one line per item per document. Lots are children of the line; lots add up to at most the line quantity, the remainder is unlotted.
- A DN may take only from lots a posted receipt brought, and not more than the lot holds (posted receipts minus deliveries, pending deliveries counted). 422 `insufficient_lot` otherwise.
- `wh_stock_levels` and all item totals are unchanged (reuse, no duplicate stock logic). Per-lot figures are derived from `wh_movement_lots` joined to `wh_movements` (posted = on hand, pending DN = reserved).

## Grants
New functions: `wh_lots_enabled` (internal, no app grant), `wh_lots_state` and `admin_set_wh_lots` (settings door, EXECUTE to the app role). `wh_create_movement` and `expiry_radar_notify` are replaced with the previous text plus the lot branches; their grants are unchanged. No new permission.

## Not in this change
- Returns (RN), adjustments and quarantine exits do not carry lots.
- The receipt entry screen has no lot fields yet; lots are sent in `POST /warehouse/movements`.
- The suggestion is advisory; a DN does not fill lots by itself.

## Tests
Web: Settings screen (off by default, hint, on and off with reason and step-up), stock-per-lot panel and suggestion mock. API: unit test of the suggestion order. The SQL (`wh_create_movement` lots branch, radar branch) was written without a database to run it against and needs the DB test run before push.

## Receipt dialog and unit cost (stacked on items 8/9, migration 1497)
- The receive dialog of 1497 gets, while the option is on, a lot number and an expiry date per line (one lot per line, its quantity is the line quantity; a second lot is another line). A date without a lot number is refused in the form. With the option off the dialog is unchanged.
- 1510 rewrites `wh_create_movement`, which 1497 patches in place for the unit cost. So 1510 re-applies the 1497 patch when `wh_line_cost()` exists (idempotent, skipped on a database without 1497); otherwise the unit cost would be lost.
New functions: `wh_lots_enabled` (internal, no app grant), `wh_lots_state` and `admin_set_wh_lots` (settings door, EXECUTE to the app role). `wh_create_movement` and `expiry_radar_notify` are replaced with the previous text plus the lot branches; their grants are unchanged. No new permission. The data reset role `pmis_reset_owner` is the only grantee on `wh_movement_lots`, with SELECT and DELETE (the privileges of every delete table in the reset plan); the reset is audited by the reset's own request and log rows.
Web: Settings screen (off by default, hint, on and off with reason and step-up), stock-per-lot panel and suggestion mock, receipt dialog (no lot fields while off; a line sends its lots with expiry while on; 422 `lots_off` covered). API: unit test of the suggestion order. The SQL (`wh_create_movement` lots branch, radar branch) was written without a database to run it against and needs the DB test run before push.
