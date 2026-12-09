# Items 22/4/10: locks overview, QR labels, warehouse bins (draft, off by default, stacked on #1552)

Spec note for PR #1591, extracted from the diff against its base branch (`feat/eng10-eng14-locks-ocr`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Items 22/4/10: locks overview, QR labels, warehouse bins (draft, off by default, stacked on #1552)
- Base branch: `feat/eng10-eng14-locks-ocr`
- Size: 50 files changed, 2290 insertions(+), 133 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1490_locks_overview.sql, 1491_warehouse_item_bins.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /overview (`apps/api/src/entity-locks/entity-locks.controller.ts`)
- GET /warehouse/bins (`apps/api/src/warehouse/warehouse-bins.controller.ts`)
- PUT /warehouse/bins/:itemId/:siteId (`apps/api/src/warehouse/warehouse-bins.controller.ts`)
- PUT /warehouse/reorder-max/:itemId (`apps/api/src/warehouse/warehouse-bins.controller.ts`)
- GET /settings/warehouse-bins (`apps/api/src/warehouse/warehouse-bins.controller.ts`)
- PUT /settings/warehouse-bins (`apps/api/src/warehouse/warehouse-bins.controller.ts`)
- GET /items/:id/serials (`apps/api/src/warehouse/warehouse.controller.ts`)

## Contract paths added
- /warehouse/items/{item_id}/serials
- /warehouse/bins
- /warehouse/bins/{item_id}/{site_id}
- /warehouse/reorder-max/{item_id}
- /settings/warehouse-bins
- /entity-locks/overview

## Schema models added
- none

## Settings keys referenced
- entity_locks.overview_title
- entity_locks.overview_note
- entity_locks.overview_source
- entity_locks.overview_all
- entity_locks.overview_none
- entity_locks.overview_what
- entity_locks.overview_reason
- entity_locks.overview_by
- entity_locks.overview_at
- wh.bins_title
- wh.bins_note
- wh.bins_on
- wh.bins_off
- wh.bins_turn_off
- wh.bins_turn_on
- settings.audited

## Strings added (key names)
- en (89): section_registers_warehouse-bins, section_documents_locks, setting_site_label, setting_site_hint, setting_document_label, setting_document_hint, kind_site, kind_document, setting_note, setting_on, setting_off, setting_turn_on, setting_turn_off, overview_title, overview_note, overview_source, overview_all, overview_register, overview_entity, overview_workflow, overview_scope_record, overview_scope_column, overview_scope_site_open, overview_what, overview_reason
- ar (89): section_registers_warehouse-bins, section_documents_locks, setting_site_label, setting_site_hint, setting_document_label, setting_document_hint, kind_site, kind_document, setting_note, setting_on, setting_off, setting_turn_on, setting_turn_off, overview_title, overview_note, overview_source, overview_all, overview_register, overview_entity, overview_workflow, overview_scope_record, overview_scope_column, overview_scope_site_open, overview_what, overview_reason

## Tests added
- item 22: the list of all locks (`apps/api/test/entity-locks-site-document.test.ts`)
- lists an open site lock for a System Admin and refuses a non-admin (`apps/api/test/entity-locks-site-document.test.ts`)
- item 10: bins per item per store (`apps/api/test/warehouse-bins.test.ts`)
- is off by default: the list says so and a write is refused (`apps/api/test/warehouse-bins.test.ts`)
- the setting is System Admin only and needs a reason and the current version (`apps/api/test/warehouse-bins.test.ts`)
- saves, changes and clears a bin; each write is audited and a repeat is refused (`apps/api/test/warehouse-bins.test.ts`)
- a view-only user cannot write a bin; the app role has no direct write on the table (`apps/api/test/warehouse-bins.test.ts`)
- item 10: the top level of a reorder limit (`apps/api/test/warehouse-bins.test.ts`)
- needs the limit first, cannot be below the reorder level, shows in the list and can be cleared (`apps/api/test/warehouse-bins.test.ts`)
- Settings > Documents > Locks > all open locks (`apps/web/src/pages/entityLockSettings.test.tsx`)
- lists the locks of every system and filters by system (`apps/web/src/pages/entityLockSettings.test.tsx`)
- entity QR labels (`apps/web/src/pages/entityQr.test.tsx`)
- the tool label carries the equipment number, the tool name, the serial, the due line (i18n), the custodian, the site and the region (`apps/web/src/pages/entityQr.test.tsx`)
- builds the address per kind from existing pages (`apps/web/src/pages/entityQr.test.tsx`)
- one label shows the code, names and extra lines (`apps/web/src/pages/entityQr.test.tsx`)
- several labels are a grid with one label each (`apps/web/src/pages/entityQr.test.tsx`)
- renders in Arabic (`apps/web/src/pages/entityQr.test.tsx`)
- serial labels: one label per serial of the item (`apps/web/src/pages/entityQr.test.tsx`)
- a document label opens the archive list of that type for its site and marks the row (deep link, no new route) (`apps/web/src/pages/library.test.tsx`)
- Settings > Registers > Warehouse bins (`apps/web/src/pages/warehouseBins.test.tsx`)
- shows the setting off and opens the reason dialog to turn it on (`apps/web/src/pages/warehouseBins.test.tsx`)
- renders in Arabic (`apps/web/src/pages/warehouseBins.test.tsx`)
- Warehouse field note (10c) (`apps/web/src/pages/warehouseFieldNote.test.tsx`)
- pre-fills the unit and the last quantity of the picked item and saves a receipt that waits for approval (`apps/web/src/pages/warehouseFieldNote.test.tsx`)
- keeps the save disabled until an item, a site and a positive quantity are set (`apps/web/src/pages/warehouseFieldNote.test.tsx`)
- saves a top level and shows the suggested order quantity (top level minus available) (`apps/web/src/pages/warehouseLogistics.test.tsx`)
- pre-fills the RMA supplier from the region vendor when the item is picked (10d) (`apps/web/src/pages/warehouseLogistics.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1490_locks_overview/migration.sql`
- `apps/api/prisma/migrations/1491_warehouse_item_bins/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/entity-locks/entity-locks.controller.ts`
- `apps/api/src/entity-locks/entity-locks.service.ts`
- `apps/api/src/warehouse/warehouse-bins.controller.ts`
- `apps/api/src/warehouse/warehouse-bins.service.ts`
- `apps/api/src/warehouse/warehouse-config.service.ts`
- `apps/api/src/warehouse/warehouse.controller.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
- `apps/web/src/api/entityLocks.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/warehouse.ts`
- `apps/web/src/api/warehouseBins.ts`
- `apps/web/src/api/warehouseLogistics.ts`
- `apps/web/src/components/EntityQr.tsx`
- `apps/web/src/components/ItemBins.tsx`
- `apps/web/src/components/SiteQr.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/CompanyRecords.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseFieldNote.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
- `apps/web/src/pages/library/Archive.tsx`
- `apps/web/src/pages/settings/EntityLockSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/WarehouseBinsSettings.tsx`
- `apps/web/src/styles/index.css`
- `contracts/openapi.yaml`
- `db/sql/1490_locks_overview.sql`
- `db/sql/1491_warehouse_item_bins.sql`
Tests:
- `apps/api/test/entity-locks-site-document.test.ts`
- `apps/api/test/warehouse-bins.test.ts`
- `apps/web/src/pages/entityLockSettings.test.tsx`
- `apps/web/src/pages/entityQr.test.tsx`
- `apps/web/src/pages/library.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/phase4b.test.tsx`
- `apps/web/src/pages/warehouseBins.test.tsx`
- `apps/web/src/pages/warehouseFieldNote.test.tsx`
- `apps/web/src/pages/warehouseLogistics.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-wh-field-note.md`
