# Warehouse inbound chain P2 + P3: packs, pallets, variants, shipment view

Contract 0.15.3250, migration 3250 (mirror db/sql/3250_wh_inbound_packing.sql, same number and name). Stacked on P1 (migration 3240, PR for branch
feat/wh-p1-shipment-fields). Settings `warehouse.packing`, ON by default. Nothing was run locally. CI is the gate. The structure follows the common inbound chain
(shipment, parts, pallets with SSCC, packs, serials in packs), not any sample file.

## What it does
- One primary item code per stock (Q2). A variant is an alias of that item (`warehouse_item_variants`). A written code is unique over all items. A receipt line can
  name the variant it arrived as (`variant_code`). Stock, serials and movements stay on the item. `entity_aliases` (0930) is not changed.
- Packs and pallets per receipt line (Q4): `wh_line_packs`, 0..n rows per line: pack_no, pallet_no (18 digits = SSCC, check digit tested, other text is free), pallet_type,
  optional qty and serials. All optional. They travel in the line of `POST /warehouse/movements` as `packs: [...]` or as flat `pack_no`, `pallet_no`, `pallet_type`.
- The serial box number: `warehouse_serials.box_no` (existing, never written before) is written from the pack of the serial when the receipt posts (the pack that lists
  the serial, else the one pack number of the line). Derived, no typing.
- Retro (Q6 and Ahmed Dec 2): `warehouse_serials.is_retro`, and while `retro_serials` is on a receipt marked `is_retro` (P1) may carry fewer serials than units.
- Shipment view (P3): `wh_shipments()` groups a parent receipt with its parts and rolls the totals up (lines, quantity, packs, pallets, lines without packing).
- Not refused: missing packing data, unknown pallet type, unregistered variant. Refused: a pack quantity above the line, a pack serial not on the line, a variant code of
  another item, text over 60 characters, packs on a non-receipt.

## Permission (nothing is widened)
- `warehouse_item_variants`: row level security, one policy for pmis_definer, no grant to pmis_app. Read through `wh_item_variants()` (module view). Written only by
  `admin_save_wh_item_variant()`, which needs the item master right (`warehouse_items` edit, as `admin_save_warehouse_item`), a reason, a step-up and an audit row.
- `wh_line_packs`: the policy of `wh_movement_lines` (select by the visibility of the movement, written only by the definer functions); pmis_app may select.
- `wh_create_movement()` and `wh_on_state()` are patched in place with single-line anchors; a missing anchor stops the migration.
- The setting is written only by `admin_set_wh_packing()` (System Admin, reason, If-Match, step-up, audit).

## New objects (for review)
Tables: `warehouse_item_variants`, `wh_line_packs`. Columns: `wh_movement_lines.variant_code`, `warehouse_serials.is_retro`. Setting `warehouse.packing`.
EXECUTE to pmis_app: `wh_packing_state`, `admin_set_wh_packing`, `wh_item_variants`, `admin_save_wh_item_variant`, `wh_item_find`, `wh_shipments`, `wh_packing_problems`.
No new permission key, role or wider grant.

## Interface
API (apps/api/src/warehouse-inbound): `GET/PUT /warehouse/inbound/packing-settings`, `GET /warehouse/inbound/shipments[/{entity_id}]`, `GET /warehouse/inbound/packing-problems`,
`GET/PUT /warehouse/items/{id}/variants`, `GET /warehouse/item-lookup?code=` (primary code, then variant: for the import). Web: Settings > Columns > Warehouse (card).

## Not in this PR
A screen to edit the variants of an item and the receipt form fields for packs (the API takes them). Import mapping of variant codes through `item-lookup`.
