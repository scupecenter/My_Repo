# feat(warehouse): lots with expiry on the receipt dialog (item 7, stacked on #1565)

Spec note for PR #1579, extracted from the diff against its base branch (`feat/warehouse-serial-valuation`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): lots with expiry on the receipt dialog (item 7, stacked on #1565)
- Base branch: `feat/warehouse-serial-valuation`
- Size: 28 files changed, 1714 insertions(+), 15 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1510_warehouse_lots.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/warehouse-lots (`apps/api/src/warehouse/warehouse-lots.controller.ts`)
- PUT /settings/warehouse-lots (`apps/api/src/warehouse/warehouse-lots.controller.ts`)
- GET /warehouse/stock/lots (`apps/api/src/warehouse/warehouse-lots.controller.ts`)
- GET /warehouse/lots/suggest (`apps/api/src/warehouse/warehouse-lots.controller.ts`)

## Contract paths added
- /settings/warehouse-lots
- /warehouse/stock/lots
- /warehouse/lots/suggest

## Schema models added
- none

## Settings keys referenced
- whlots.title
- whlots.note
- whlots.hint
- whlots.enabled
- seclocks.in_force
- whlots.enabled_note
- seclocks.updated
- whlots.never
- whlots.readonly
- common.save
- settings.audited
- whlots.confirm
- locks.on
- locks.off

## Strings added (key names)
- en (18): section_registers_warehouse-lots, title, note, enabled, hint, enabled_note, never, readonly, confirm, stock_title, stock_hint, stock_note, lot, expiry, no_expiry, expired, soon, rc_hint
- ar (18): section_registers_warehouse-lots, title, note, enabled, hint, enabled_note, never, readonly, confirm, stock_title, stock_hint, stock_note, lot, expiry, no_expiry, expired, soon, rc_hint

## Tests added
- warehouse lots suggestion (`apps/api/test/warehouse-lots-unit.test.ts`)
- takes the oldest expiry first, uses only what is available, and reports the shortfall (`apps/api/test/warehouse-lots-unit.test.ts`)
- lists nothing while the option is off and rejects a bad quantity (`apps/api/test/warehouse-lots-unit.test.ts`)
- Settings, Warehouse lots (`apps/web/src/pages/settings/warehouseLots.test.tsx`)
- is off by default, shows its hint, turns on with a reason and turns off again (`apps/web/src/pages/settings/warehouseLots.test.tsx`)
- Receipt dialog lot fields (`apps/web/src/pages/warehouseLotsReceipt.test.tsx`)
- has no lot field while the option is off and gets lot number and expiry once it is on (`apps/web/src/pages/warehouseLotsReceipt.test.tsx`)
- Warehouse stock per lot (`apps/web/src/pages/warehouseLotsStock.test.tsx`)
- shows no lots while off, then the lots with the oldest expiry first once an admin turns it on (`apps/web/src/pages/warehouseLotsStock.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1510_warehouse_lots/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/warehouse/warehouse-lots.controller.ts`
- `apps/api/src/warehouse/warehouse-lots.service.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/api/warehouse.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/WarehouseLots.tsx`
- `contracts/openapi.yaml`
- `db/sql/1510_warehouse_lots.sql`
- `db/sql/app_grants.sql`
Tests:
- `apps/api/test/warehouse-lots-unit.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/warehouseLots.test.tsx`
- `apps/web/src/pages/warehouseLotsReceipt.test.tsx`
- `apps/web/src/pages/warehouseLotsStock.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-warehouse-lots-fefo.md`
- `docs/reference/relations-map.md`
- `docs/spec/warehouse-lots-fefo.md`
