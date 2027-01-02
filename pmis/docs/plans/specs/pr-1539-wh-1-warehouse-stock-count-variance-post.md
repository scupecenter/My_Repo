# WH-1: warehouse stock count, variance posts as an ordinary adjustment (draft)

Spec note for PR #1539, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-1: warehouse stock count, variance posts as an ordinary adjustment (draft)
- Base branch: `main`
- Size: 23 files changed, 1169 insertions(+), 62 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021242_warehouse_stock_count.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /warehouse/stock-count-settings (`apps/api/src/stockcount/stock-count.controller.ts`)
- GET /settings/warehouse-stock-count (`apps/api/src/stockcount/stock-count.controller.ts`)
- PUT /settings/warehouse-stock-count (`apps/api/src/stockcount/stock-count.controller.ts`)

## Contract paths added
- /warehouse/stock-count-settings
- /settings/warehouse-stock-count

## Schema models added
- none

## Settings keys referenced
- count.settings_title
- count.settings_note
- count.enabled
- common.save
- settings.audited
- count.confirm_note

## Strings added (key names)
- en (132): button, hint, title, note, search, add, empty_lines, item, system, counted, variance, reason, reason_hint, submit, toast, posted_as, done_note, settings_title, settings_note, enabled, confirm_note, link_failed, expand, step_role, step_role_note
- ar (132): button, hint, title, note, search, add, empty_lines, item, system, counted, variance, reason, reason_hint, submit, toast, posted_as, done_note, settings_title, settings_note, enabled, confirm_note, link_failed, expand, step_role, step_role_note

## Tests added
- WH-1 stock count (`apps/api/test/stock-count-wiring.test.ts`)
- every SQL door the service calls is defined by a migration (`apps/api/test/stock-count-wiring.test.ts`)
- every route of the controller is in the contract (`apps/api/test/stock-count-wiring.test.ts`)
- the classes are registered in the app module (`apps/api/test/stock-count-wiring.test.ts`)
- stock count setting (off by default) (`apps/web/src/pages/stockCount.test.tsx`)
- is off until an admin switches it on with step-up, a reason and the version (`apps/web/src/pages/stockCount.test.tsx`)
- shows the Settings screen (`apps/web/src/pages/stockCount.test.tsx`)
- the count sheet (`apps/web/src/pages/stockCount.test.tsx`)
- posts only the lines that differ, as one adjustment with a reason (`apps/web/src/pages/stockCount.test.tsx`)
- shows no count button while the switch is off (`apps/web/src/pages/stockCount.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/202701021242_warehouse_stock_count/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/stockcount/stock-count.controller.ts`
- `apps/api/src/stockcount/stock-count.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/stockCount.ts`
- `apps/web/src/components/StockCountSheet.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/StockCountSettings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/202701021242_warehouse_stock_count.sql`
Tests:
- `apps/api/test/stock-count-wiring.test.ts`
- `apps/web/src/pages/stockCount.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-warehouse-stock-count.md`
- `docs/ops/warehouse-stock-count.md`
