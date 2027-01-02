# feat(warehouse): per-store stock (WH-10, migration 1594)

Spec note for PR #1639, extracted from the diff against its base branch (`feat/warehouse-lots-receipt-item7`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): per-store stock (WH-10, migration 1594)
- Base branch: `feat/warehouse-lots-receipt-item7`
- Size: 28 files changed, 1290 insertions(+), 17 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1540_wh_stores.sql, 1594_wh_store_stock.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /stores (`apps/api/src/warehouse/warehouse.controller.ts`)
- POST /stores (`apps/api/src/warehouse/warehouse.controller.ts`)
- PUT /stores/:storeId (`apps/api/src/warehouse/warehouse.controller.ts`)
- GET /stock/stores (`apps/api/src/warehouse/warehouse.controller.ts`)

## Contract paths added
- /warehouse/stores
- /warehouse/stores/{store_id}
- /warehouse/stock/stores

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (23): tab_stores, st_note, rc_store, rc_store_hint, rc_store_none, ss_title, ss_note, ss_store, ss_all, ss_no_store, ss_empty, st_new, st_edit, st_name, st_region, st_region_hint, st_show_off, st_empty, st_saved, st_off_hint, st_off_reason, st_on_reason, st_reactivate
- ar (23): tab_stores, st_note, rc_store, rc_store_hint, rc_store_none, ss_title, ss_note, ss_store, ss_all, ss_no_store, ss_empty, st_new, st_edit, st_name, st_region, st_region_hint, st_show_off, st_empty, st_saved, st_off_hint, st_off_reason, st_on_reason, st_reactivate

## Tests added
- Stores (1540) (`apps/api/test/warehouse-logistics.test.ts`)
- an admin creates, changes and switches off a store; the code is unique; a viewer reads but cannot write (`apps/api/test/warehouse-logistics.test.ts`)
- Stock per store (1594) (`apps/api/test/warehouse-logistics.test.ts`)
- keeps a store on a receipt, refuses an unknown or switched-off store, lists stock per store and refuses taking more than a store holds (`apps/api/test/warehouse-logistics.test.ts`)
- Warehouse stores (`apps/web/src/pages/warehouseStores.test.tsx`)
- adds a store to a region, edits it and switches it off (`apps/web/src/pages/warehouseStores.test.tsx`)
- shows the stock per store and the store choice on a receipt only once a store exists (1594) (`apps/web/src/pages/warehouseStores.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1540_wh_stores/migration.sql`
- `apps/api/prisma/migrations/1594_wh_store_stock/migration.sql`
- `apps/api/src/warehouse/warehouse-config.service.ts`
- `apps/api/src/warehouse/warehouse.controller.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/api/warehouse.ts`
- `apps/web/src/api/warehouseStores.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseStores.tsx`
- `contracts/openapi.yaml`
- `db/sql/1540_wh_stores.sql`
- `db/sql/1594_wh_store_stock.sql`
Tests:
- `apps/api/test/warehouse-logistics.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/warehouseP7.test.tsx`
- `apps/web/src/pages/warehouseStores.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-wh-store-stock.md`
- `docs/changelog-fragments/2026-12-01-wh-stores.md`
- `docs/spec/warehouse-store-stock.md`
- `docs/spec/warehouse-stores.md`
