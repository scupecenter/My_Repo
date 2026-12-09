# feat(warehouse): preferred supplier and supplier list per item (WH-10)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Spec note for PR #1612, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): preferred supplier and supplier list per item (WH-10)
- Base branch: `main`
- Size: 18 files changed, 552 insertions(+)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1541_wh_item_suppliers.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /items/:itemId/suppliers (`apps/api/src/warehouse/warehouse.controller.ts`)
- PUT /items/:itemId/suppliers/:partyId (`apps/api/src/warehouse/warehouse.controller.ts`)

## Contract paths added
- /warehouse/items/{item_id}/suppliers
- /warehouse/items/{item_id}/suppliers/{party_id}

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (13): sup_open, sup_open_hint, sup_title, sup_preferred, sup_preferred_hint, sup_empty, sup_party, sup_state, sup_state_hint, sup_s_listed, sup_s_preferred, sup_s_removed, sup_saved
- ar (13): sup_open, sup_open_hint, sup_title, sup_preferred, sup_preferred_hint, sup_empty, sup_party, sup_state, sup_state_hint, sup_s_listed, sup_s_preferred, sup_s_removed, sup_saved

## Tests added
- Suppliers per item (1541) (`apps/api/test/warehouse-logistics.test.ts`)
- lists a supplier, prefers another (one preferred at most), removes one; only supplier parties; a viewer reads only (`apps/api/test/warehouse-logistics.test.ts`)
- Warehouse item suppliers (`apps/web/src/pages/warehouseItemSuppliers.test.tsx`)
- lists two suppliers, makes the second the preferred one and removes the first (`apps/web/src/pages/warehouseItemSuppliers.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1541_wh_item_suppliers/migration.sql`
- `apps/api/src/warehouse/warehouse-config.service.ts`
- `apps/api/src/warehouse/warehouse.controller.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/warehouseSuppliers.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseItemSuppliers.tsx`
- `contracts/openapi.yaml`
- `db/sql/1541_wh_item_suppliers.sql`
Tests:
- `apps/api/test/warehouse-logistics.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/warehouseItemSuppliers.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-wh-item-suppliers.md`
- `docs/spec/warehouse-item-suppliers.md`

## Done (verified 2026-12-09)

- 1541_wh_item_suppliers + mirror
- both routes in warehouse.controller.ts
- pages/WarehouseItemSuppliers.tsx + warehouseItemSuppliers.test.tsx
- warehouse-logistics.test.ts
- fragment and spec doc on main
