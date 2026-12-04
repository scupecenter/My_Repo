# feat(warehouse): bin per store (WH-10, migration 1602)

Spec note for PR #1652, extracted from the diff against its base branch (`feat/wh10-pick-list`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): bin per store (WH-10, migration 1602)
- Base branch: `feat/wh10-pick-list`
- Size: 17 files changed, 345 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1602_wh_item_store_bins.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PUT /warehouse/store-bins/:itemId/:storeId (`apps/api/src/warehouse/warehouse-bins.controller.ts`)

## Contract paths added
- /warehouse/store-bins/{item_id}/{store_id}

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (4): pk_set_bin, pk_set_bin_hint, pk_save_bin, pk_reason
- ar (4): pk_set_bin, pk_set_bin_hint, pk_save_bin, pk_reason

## Tests added
- Bin per store (1602) (`apps/api/test/warehouse-logistics.test.ts`)
- is refused to a viewer, and for an unknown store; the write is audited by the database (`apps/api/test/warehouse-logistics.test.ts`)
- saves, changes and clears the bin of an item in a store once the bins setting is on (`apps/api/test/warehouse-logistics.test.ts`)
- sets the bin of an item in the store of the document, with a reason, and shows the store bin first (1602) (`apps/web/src/pages/warehouseStores.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1602_wh_item_store_bins/migration.sql`
- `apps/api/src/warehouse/warehouse-bins.controller.ts`
- `apps/api/src/warehouse/warehouse-bins.service.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
- `apps/web/src/api/warehouseStores.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `contracts/openapi.yaml`
- `db/sql/1602_wh_item_store_bins.sql`
Tests:
- `apps/api/test/warehouse-logistics.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/warehouseStores.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-wh-store-bins.md`
- `docs/spec/warehouse-pick-list.md`
