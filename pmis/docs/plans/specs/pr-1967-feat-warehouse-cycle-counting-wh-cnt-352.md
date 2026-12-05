# feat(warehouse): cycle counting (WH-CNT, 3520)

Spec note for PR #1967, extracted from the diff against its base branch (`feat/wh-bins-locations`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): cycle counting (WH-CNT, 3520)
- Base branch: `feat/wh-bins-locations`
- Size: 26 files changed, 2296 insertions(+), 18 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1491_warehouse_item_bins.sql, 3520_warehouse_cycle_counts.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /warehouse/counts (`apps/api/src/warehouse/warehouse-counts.controller.ts`)
- POST /warehouse/counts (`apps/api/src/warehouse/warehouse-counts.controller.ts`)
- GET /warehouse/counts/:id (`apps/api/src/warehouse/warehouse-counts.controller.ts`)
- POST /warehouse/counts/:id/items (`apps/api/src/warehouse/warehouse-counts.controller.ts`)
- PUT /warehouse/counts/:id/lines (`apps/api/src/warehouse/warehouse-counts.controller.ts`)
- POST /warehouse/counts/:id/close (`apps/api/src/warehouse/warehouse-counts.controller.ts`)
- POST /warehouse/counts/:id/cancel (`apps/api/src/warehouse/warehouse-counts.controller.ts`)
- GET /settings/warehouse-counts (`apps/api/src/warehouse/warehouse-counts.controller.ts`)
- PUT /settings/warehouse-counts (`apps/api/src/warehouse/warehouse-counts.controller.ts`)

## Contract paths added
- /warehouse/counts
- /warehouse/counts/{id}
- /warehouse/counts/{id}/items
- /warehouse/counts/{id}/lines
- /warehouse/counts/{id}/close
- /warehouse/counts/{id}/cancel
- /settings/warehouse-counts

## Schema models added
- none

## Settings keys referenced
- wh.cnt_set_enabled
- wh.cnt_note
- wh.cnt_set_freeze
- wh.cnt_set_freeze_note
- wh.cnt_set_reason
- wh.cnt_set_reason_note
- wh.cnt_title
- wh.cnt_on
- wh.cnt_off
- wh.bins_turn_off
- wh.bins_turn_on
- settings.audited

## Strings added (key names)
- en (43): section_registers_warehouse-counts, cnt_title, cnt_note, cnt_set_enabled, cnt_set_freeze, cnt_set_freeze_note, cnt_set_reason, cnt_set_reason_note, cnt_on, cnt_off, cnt_list_title, cnt_new, cnt_none, cnt_central, cnt_progress, cnt_frozen, cnt_status_open, cnt_status_closed, cnt_status_cancelled, cnt_scope, cnt_scope_store, cnt_scope_items, cnt_scope_all, cnt_whole_store, cnt_find_item
- ar (43): section_registers_warehouse-counts, cnt_title, cnt_note, cnt_set_enabled, cnt_set_freeze, cnt_set_freeze_note, cnt_set_reason, cnt_set_reason_note, cnt_on, cnt_off, cnt_list_title, cnt_new, cnt_none, cnt_central, cnt_progress, cnt_frozen, cnt_status_open, cnt_status_closed, cnt_status_cancelled, cnt_scope, cnt_scope_store, cnt_scope_items, cnt_scope_all, cnt_whole_store, cnt_find_item

## Tests added
- cycle counting (`apps/api/test/warehouse-counts.test.ts`)
- is off by default: the list is empty and opening a sheet is refused (`apps/api/test/warehouse-counts.test.ts`)
- the setting is System Admin only and needs a reason and the current version (`apps/api/test/warehouse-counts.test.ts`)
- opens a sheet with a snapshot, freezes the item, takes counts and closes into one draft adjustment (`apps/api/test/warehouse-counts.test.ts`)
- a view-only user cannot write; the app role has no direct write on the tables (`apps/api/test/warehouse-counts.test.ts`)
- Settings > Registers > Cycle counting (`apps/web/src/pages/warehouseCounts.test.tsx`)
- shows each switch off and opens the reason dialog (`apps/web/src/pages/warehouseCounts.test.tsx`)
- Warehouse > Counts (`apps/web/src/pages/warehouseCounts.test.tsx`)
- has no Counts tab while the setting is off (`apps/web/src/pages/warehouseCounts.test.tsx`)
- lists sheets, shows the live variance while typing a counted quantity (`apps/web/src/pages/warehouseCounts.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1491_warehouse_item_bins/migration.sql`
- `apps/api/prisma/migrations/3520_warehouse_cycle_counts/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/warehouse/warehouse-counts.controller.ts`
- `apps/api/src/warehouse/warehouse-counts.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/warehouseCounts.ts`
- `apps/web/src/components/WarehouseCounts.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/WarehouseCountsSettings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1491_warehouse_item_bins.sql`
- `db/sql/3520_warehouse_cycle_counts.sql`
Tests:
- `apps/api/test/warehouse-counts.test.ts`
- `apps/api/test/warehouse-locations.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/warehouseCounts.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-warehouse-cycle-counts.md`
- `docs/spec/warehouse-cycle-counts.md`
