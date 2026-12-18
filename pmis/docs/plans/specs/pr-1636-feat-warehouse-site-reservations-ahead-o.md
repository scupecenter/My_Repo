# feat(warehouse): site reservations ahead of issue (WH-10)

Spec note for PR #1636, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): site reservations ahead of issue (WH-10)
- Base branch: `main`
- Size: 26 files changed, 1267 insertions(+), 12 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1542_wh_reservations.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /reservations (`apps/api/src/warehouse/warehouse.controller.ts`)
- POST /reservations (`apps/api/src/warehouse/warehouse.controller.ts`)
- POST /reservations/:id/release (`apps/api/src/warehouse/warehouse.controller.ts`)

## Contract paths added
- /warehouse/reservations
- /warehouse/reservations/{reservation_id}/release

## Schema models added
- none

## Settings keys referenced
- common.loading
- whr.set_title
- whr.set_note
- whr.set_enabled_hint
- whr.set_enabled
- whr.set_days_hint
- whr.set_days
- tstd.settings_updated
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (2): section_screens_warehouse, tab_reservations
- ar (2): section_screens_warehouse, tab_reservations

## Tests added
- Site reservations (1542) (`apps/api/test/warehouse-logistics.test.ts`)
- is off by default, then holds stock for a site, refuses more than is free, releases, and a viewer cannot reserve (`apps/api/test/warehouse-logistics.test.ts`)
- Warehouse reservations (`apps/web/src/pages/warehouseReservations.test.tsx`)
- shows no Reservations tab while the setting is off (`apps/web/src/pages/warehouseReservations.test.tsx`)
- the admin switches the setting on with a reason (Settings > Screens > Warehouse) (`apps/web/src/pages/warehouseReservations.test.tsx`)
- reserves stock for a site and releases it (`apps/web/src/pages/warehouseReservations.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1542_wh_reservations/migration.sql`
- `apps/api/src/warehouse/warehouse-config.service.ts`
- `apps/api/src/warehouse/warehouse.controller.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/api/warehouseReservations.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseReservations.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/WhReservationSettings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1542_wh_reservations.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/api/test/warehouse-logistics.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/warehouseReservations.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-wh-reservations.md`
- `docs/spec/warehouse-reservations.md`
