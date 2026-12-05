# Warehouse item bins (item 10)

The bin or shelf of an item in one store. Off by default (Settings > Registers > Warehouse bins, `warehouse.bins.enabled`).

## Behaviour

- One text (1 to 60 characters) per item per store. A store is the site that holds the stock, the same key as the site stock quantity. An empty text clears the row.
- Writing needs the Warehouse items admin right, a reason and an unlocked item (entity lock kind `wh_item`). Every write is audited.
- Reads follow the region rules of site-bound tables. While the setting is off the list answers `enabled=false` and the writer refuses.
- Optional top stock level per item (`warehouse_reorder_limits.max_level`); the suggested order quantity is the top level minus the available quantity.
- Web: an item bins button on the Warehouse items tab (only when on), a Settings section, bins shown beside the reorder suggestions in Warehouse logistics.
- Arabic RTL and English strings (`wh.bin_*`).

## API

`GET /warehouse/bins`, `PUT /warehouse/bins/{itemId}/{siteId}`, `PUT /warehouse/reorder-max/{itemId}`, `GET` and `PUT /settings/warehouse-bins`.

## Migration

7271 (`db/sql/7271_warehouse_item_bins.sql`, identical mirror): table with RLS, setting functions, definer-only writer, list function, `max_level` column.

## Tests

`apps/api/test/warehouse-bins.test.ts`, `apps/web/src/pages/warehouseBins.test.tsx`, `warehouseLogistics.test.tsx`.
