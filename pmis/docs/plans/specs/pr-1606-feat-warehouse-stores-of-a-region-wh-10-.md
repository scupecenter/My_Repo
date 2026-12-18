# feat(warehouse): stores of a region (WH-10 stores, step 1)

Spec note for PR #1606, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): stores of a region (WH-10 stores, step 1)
- Base branch: `main`
- Size: 18 files changed, 684 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1540_wh_stores.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /stores (`apps/api/src/warehouse/warehouse.controller.ts`)
- POST /stores (`apps/api/src/warehouse/warehouse.controller.ts`)
- PUT /stores/:storeId (`apps/api/src/warehouse/warehouse.controller.ts`)

## Contract paths added
- /warehouse/stores
- /warehouse/stores/{store_id}

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (14): tab_stores, st_stores_note, st_new, st_edit, st_name, st_region, st_region_hint, st_show_off, st_empty, st_saved, st_off_hint, st_off_reason, st_on_reason, st_reactivate
- ar (14): tab_stores, st_stores_note, st_new, st_edit, st_name, st_region, st_region_hint, st_show_off, st_empty, st_saved, st_off_hint, st_off_reason, st_on_reason, st_reactivate

## Tests added
- Stores (1540) (`apps/api/test/warehouse-logistics.test.ts`)
- an admin creates, changes and switches off a store; the code is unique; a viewer reads but cannot write (`apps/api/test/warehouse-logistics.test.ts`)
- Warehouse stores (`apps/web/src/pages/warehouseStores.test.tsx`)
- adds a store to a region, edits it and switches it off (`apps/web/src/pages/warehouseStores.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1540_wh_stores/migration.sql`
- `apps/api/src/warehouse/warehouse-config.service.ts`
- `apps/api/src/warehouse/warehouse.controller.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/warehouseStores.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseStores.tsx`
- `contracts/openapi.yaml`
- `db/sql/1540_wh_stores.sql`
Tests:
- `apps/api/test/warehouse-logistics.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/warehouseStores.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-wh-stores.md`
- `docs/spec/warehouse-stores.md`
