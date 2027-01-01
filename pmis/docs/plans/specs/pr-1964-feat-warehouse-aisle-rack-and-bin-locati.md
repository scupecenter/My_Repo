# feat(warehouse): aisle, rack and bin locations (WH-LOC, 3490)

Spec note for PR #1964, extracted from the diff against its base branch (`feat/wh4-qr-labels`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): aisle, rack and bin locations (WH-LOC, 3490)
- Base branch: `feat/wh4-qr-labels`
- Size: 25 files changed, 1847 insertions(+), 12 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1255_reorder_max.sql, 3490_warehouse_locations.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /warehouse/locations (`apps/api/src/warehouse/warehouse-locations.controller.ts`)
- POST /warehouse/locations (`apps/api/src/warehouse/warehouse-locations.controller.ts`)
- PATCH /warehouse/locations/:id (`apps/api/src/warehouse/warehouse-locations.controller.ts`)
- DELETE /warehouse/locations/:id (`apps/api/src/warehouse/warehouse-locations.controller.ts`)
- PUT /warehouse/bins/:itemId/:siteId/location (`apps/api/src/warehouse/warehouse-locations.controller.ts`)
- POST /warehouse/pick-order (`apps/api/src/warehouse/warehouse-locations.controller.ts`)
- GET /settings/warehouse-locations (`apps/api/src/warehouse/warehouse-locations.controller.ts`)
- PUT /settings/warehouse-locations (`apps/api/src/warehouse/warehouse-locations.controller.ts`)

## Contract paths added
- /warehouse/locations
- /warehouse/locations/{id}
- /warehouse/bins/{item_id}/{site_id}/location
- /warehouse/pick-order
- /settings/warehouse-locations

## Schema models added
- none

## Settings keys referenced
- wh.loc_title
- wh.loc_note
- wh.loc_on
- wh.loc_off
- wh.bins_turn_off
- wh.bins_turn_on
- settings.audited
- wh.loc_list_title
- wh.bins_find_site
- wh.bins_store
- wh.loc_add
- wh.loc_none
- wh.loc_inactive
- wh.loc_placed
- wh.loc_add_inner
- wh.edit
- wh.loc_delete
- wh.loc_kind
- wh.loc_code
- wh.loc_label
- wh.loc_active
- wh.loc_delete_title
- wh.loc_delete_note

## Strings added (key names)
- en (23): section_registers_warehouse-locations, loc_title, loc_note, loc_on, loc_off, loc_list_title, loc_add, loc_add_inner, loc_none, loc_kind, loc_kind_aisle, loc_kind_rack, loc_kind_bin, loc_code, loc_label, loc_active, loc_inactive, loc_placed, loc_delete, loc_delete_title, loc_delete_note, loc_pick, loc_pick_none
- ar (23): section_registers_warehouse-locations, loc_title, loc_note, loc_on, loc_off, loc_list_title, loc_add, loc_add_inner, loc_none, loc_kind, loc_kind_aisle, loc_kind_rack, loc_kind_bin, loc_code, loc_label, loc_active, loc_inactive, loc_placed, loc_delete, loc_delete_title, loc_delete_note, loc_pick, loc_pick_none

## Tests added
- warehouse locations (`apps/api/test/warehouse-locations.test.ts`)
- is off by default: the list says so and a write is refused (`apps/api/test/warehouse-locations.test.ts`)
- the setting is System Admin only and needs a reason and the current version (`apps/api/test/warehouse-locations.test.ts`)
- builds an aisle, rack and bin tree; the path, the kind order and duplicates are enforced (`apps/api/test/warehouse-locations.test.ts`)
- places an item, the bin text follows the location, the pick order follows the path, and a used location cannot be deleted (`apps/api/test/warehouse-locations.test.ts`)
- a view-only user cannot write; the app role has no direct write on the table (`apps/api/test/warehouse-locations.test.ts`)
- Settings > Registers > Warehouse locations (`apps/web/src/pages/warehouseLocations.test.tsx`)
- shows the setting off and opens the reason dialog to turn it on (`apps/web/src/pages/warehouseLocations.test.tsx`)
- shows the list section when on (`apps/web/src/pages/warehouseLocations.test.tsx`)
- renders in Arabic (`apps/web/src/pages/warehouseLocations.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1255_reorder_max/migration.sql`
- `apps/api/prisma/migrations/3490_warehouse_locations/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/warehouse/warehouse-locations.controller.ts`
- `apps/api/src/warehouse/warehouse-locations.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/warehouseBins.ts`
- `apps/web/src/api/warehouseLocations.ts`
- `apps/web/src/components/ItemBins.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/WarehouseLocationsSettings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1255_reorder_max.sql`
- `db/sql/3490_warehouse_locations.sql`
Tests:
- `apps/api/test/warehouse-locations.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/warehouseLocations.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-warehouse-locations.md`
- `docs/spec/warehouse-locations.md`
