# Warehouse locations (WH-LOC, migration 3490)

Aisle, rack and bin locations below a store. Builds on the bin text of an item per store (migration 1491). Off by default.

## Setting
`warehouse.locations.enabled` (Settings > Registers > Warehouse locations, System Admin, reason and version required, audited). Locations also need the bins setting on.

## Data
- `warehouse_locations`: store, region, parent, kind (aisle, rack, bin), code, optional label, path (codes joined by `/`), active, version. RLS by region. Written only by definer functions; the app role has SELECT only.
- `warehouse_item_bins.location_id`: the location of an item in a store. The bin text follows the location path unless a person typed another text (manual override stays).
- Kind order: a rack sits under an aisle, a bin under a rack or an aisle. A path is unique per store.
- A location with inner locations or placed items cannot be deleted; it is switched off instead. An inactive location cannot take new items.

## Rights
Same Warehouse items admin right as the bins. No new permission key. Reads follow the region scope.

## Routes
`GET/POST /warehouse/locations`, `PATCH/DELETE /warehouse/locations/{id}`, `PUT /warehouse/bins/{item_id}/{site_id}/location`, `POST /warehouse/pick-order`, `GET/PUT /settings/warehouse-locations`. The bin list rows carry `location_id` and `location_path`.

## Picking order
`POST /warehouse/pick-order` returns the given items of a store ordered by location path; items without a location come last. Read only.

## Screens
Settings screen with the switch and a per-store tree (add, edit, switch off, delete), mobile friendly, English and Arabic. The Warehouse list Bins dialog gets a location select. Every write is audited with a reason.
