# feat(ui): QR labels for register records and warehouse items (WH-4)

Spec note for PR #1600, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(ui): QR labels for register records and warehouse items (WH-4)
- Base branch: `main`
- Size: 80 files changed, 4087 insertions(+), 132 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021334_entity_locks_site_document.sql, 1471_document_ocr_options.sql, 202701021335_locks_overview.sql, 202701021336_warehouse_item_bins.sql, 202701021337_ui_qr_labels.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PUT /ocr (`apps/api/src/documents/document-text.controller.ts`)
- GET /overview (`apps/api/src/entity-locks/entity-locks.controller.ts`)
- GET / (`apps/api/src/settings/entity-lock-settings.controller.ts`)
- PUT /:kind (`apps/api/src/settings/entity-lock-settings.controller.ts`)
- GET /warehouse/bins (`apps/api/src/warehouse/warehouse-bins.controller.ts`)
- PUT /warehouse/bins/:itemId/:siteId (`apps/api/src/warehouse/warehouse-bins.controller.ts`)
- PUT /warehouse/reorder-max/:itemId (`apps/api/src/warehouse/warehouse-bins.controller.ts`)
- GET /settings/warehouse-bins (`apps/api/src/warehouse/warehouse-bins.controller.ts`)
- PUT /settings/warehouse-bins (`apps/api/src/warehouse/warehouse-bins.controller.ts`)
- GET /items/:id/serials (`apps/api/src/warehouse/warehouse.controller.ts`)

## Contract paths added
- /admin/document-search-index/ocr
- /settings/entity-locks
- /settings/entity-locks/{kind}
- /warehouse/items/{item_id}/serials
- /warehouse/bins
- /warehouse/bins/{item_id}/{site_id}
- /warehouse/reorder-max/{item_id}
- /settings/warehouse-bins
- /entity-locks/overview

## Schema models added
- none

## Settings keys referenced
- settings.audited
- dsi.ocr_title
- dsi.ocr_note
- dsi.ocr_on
- dsi.ocr_off
- dsi.ocr_limits
- dsi.ocr_turn_off
- dsi.ocr_turn_on
- dsi.ocr_edit
- dsi.ocr_langs
- dsi.ocr_pages
- dsi.ocr_mb
- dsi.ocr_batch
- entity_locks.setting_on
- entity_locks.setting_off
- entity_locks.setting_turn_off
- entity_locks.setting_turn_on
- entity_locks.overview_title
- entity_locks.overview_note
- entity_locks.overview_source
- entity_locks.overview_all
- entity_locks.overview_none
- entity_locks.overview_what
- entity_locks.overview_reason
- entity_locks.overview_by
- entity_locks.overview_at
- entity_locks.setting_note
- common.loading
- qrl.set_title
- qrl.set_note
- and 12 more

## Strings added (key names)
- en (85): section_registers_warehouse-bins, section_documents_locks, none, setting_site_label, setting_site_hint, setting_document_label, setting_document_hint, kind_site, kind_document, setting_note, setting_on, setting_off, setting_turn_on, setting_turn_off, overview_title, overview_note, overview_source, overview_all, overview_register, overview_entity, overview_workflow, overview_scope_record, overview_scope_column, overview_scope_site_open, overview_what
- ar (85): section_registers_warehouse-bins, section_documents_locks, none, setting_site_label, setting_site_hint, setting_document_label, setting_document_hint, kind_site, kind_document, setting_note, setting_on, setting_off, setting_turn_on, setting_turn_off, overview_title, overview_note, overview_source, overview_all, overview_register, overview_entity, overview_workflow, overview_scope_record, overview_scope_column, overview_scope_site_open, overview_what

## Tests added
- ENG-10: the two switches (`apps/api/test/entity-locks-site-document.test.ts`)
- both kinds are off by default; only a System Admin reads or changes them (`apps/api/test/entity-locks-site-document.test.ts`)
- a change needs a reason and the current version, and is audited (`apps/api/test/entity-locks-site-document.test.ts`)
- ENG-10: a locked site (`apps/api/test/entity-locks-site-document.test.ts`)
- cannot be locked while the kind is off; once on, a lock refuses the writers for a non-admin and the list says so (`apps/api/test/entity-locks-site-document.test.ts`)
- a site column lock refuses a patch that names the column; a non-admin cannot lock (`apps/api/test/entity-locks-site-document.test.ts`)
- item 22: the list of all locks (`apps/api/test/entity-locks-site-document.test.ts`)
- lists an open site lock for a System Admin and refuses a non-admin (`apps/api/test/entity-locks-site-document.test.ts`)
- ocrKindOf (`apps/api/test/ocr.test.ts`)
- reads scanned pdf and raster images, not svg, gif, webp or office files (`apps/api/test/ocr.test.ts`)
- ocrConfigFrom (`apps/api/test/ocr.test.ts`)
- keeps good values, clamps numbers, and refuses a language list that is not plain codes (`apps/api/test/ocr.test.ts`)
- ocrBytes (`apps/api/test/ocr.test.ts`)
- reads an image with one tesseract call and normalises the text (`apps/api/test/ocr.test.ts`)
- draws the pdf pages with the page cap, reads each in order and removes the temp directory (`apps/api/test/ocr.test.ts`)
- answers empty for blank text, unsupported for other files, too_large over the cap, and failed when a program fails (`apps/api/test/ocr.test.ts`)
- qr_labels (1519): a list of register keys and a switch; anything else is refused (`apps/api/test/ui-features.test.ts`)
- item 10: bins per item per store (`apps/api/test/warehouse-bins.test.ts`)
- is off by default: the list says so and a write is refused (`apps/api/test/warehouse-bins.test.ts`)
- the setting is System Admin only and needs a reason and the current version (`apps/api/test/warehouse-bins.test.ts`)
- saves, changes and clears a bin; each write is audited and a repeat is refused (`apps/api/test/warehouse-bins.test.ts`)
- a view-only user cannot write a bin; the app role has no direct write on the table (`apps/api/test/warehouse-bins.test.ts`)
- item 10: the top level of a reorder limit (`apps/api/test/warehouse-bins.test.ts`)
- needs the limit first, cannot be below the reorder level, shows in the list and can be cleared (`apps/api/test/warehouse-bins.test.ts`)
- Settings > Documents > Search index > OCR (`apps/web/src/pages/documentSearchIndex.test.tsx`)
- shows the OCR counts, the state off and the limits (`apps/web/src/pages/documentSearchIndex.test.tsx`)
- shows no OCR card when the server sends no OCR settings, and renders in Arabic (`apps/web/src/pages/documentSearchIndex.test.tsx`)
- renders the card in Arabic (`apps/web/src/pages/documentSearchIndex.test.tsx`)
- Settings > Documents > Locks (`apps/web/src/pages/entityLockSettings.test.tsx`)
- shows both kinds off and opens the reason dialog to turn one on (`apps/web/src/pages/entityLockSettings.test.tsx`)
- renders in Arabic (`apps/web/src/pages/entityLockSettings.test.tsx`)
- The lock button of a site or a document (`apps/web/src/pages/entityLockSettings.test.tsx`)
- is hidden while the kind is off (`apps/web/src/pages/entityLockSettings.test.tsx`)
- shows once the kind is on (`apps/web/src/pages/entityLockSettings.test.tsx`)
- Settings > Documents > Locks > all open locks (`apps/web/src/pages/entityLockSettings.test.tsx`)
- lists the locks of every system and filters by system (`apps/web/src/pages/entityLockSettings.test.tsx`)
- entity QR labels (`apps/web/src/pages/entityQr.test.tsx`)
- the tool label carries the equipment number, the tool name, the serial, the due line (i18n), the custodian, the site and the region (`apps/web/src/pages/entityQr.test.tsx`)
- the warehouse item labels (column, serial labels, bulk) show only when Settings > Screens > Records switches them on (`apps/web/src/pages/entityQr.test.tsx`)
- builds the address per kind from existing pages (`apps/web/src/pages/entityQr.test.tsx`)
- and 9 more

## Files
Code:
- `apps/api/prisma/migrations/202701021334_entity_locks_site_document/migration.sql`
- `apps/api/prisma/migrations/1471_document_ocr_options/migration.sql`
- `apps/api/prisma/migrations/202701021335_locks_overview/migration.sql`
- `apps/api/prisma/migrations/202701021336_warehouse_item_bins/migration.sql`
- `apps/api/prisma/migrations/202701021337_ui_qr_labels/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/documents/document-text.controller.ts`
- `apps/api/src/documents/document-text.service.ts`
- `apps/api/src/documents/ocr.ts`
- `apps/api/src/entity-locks/entity-locks.controller.ts`
- `apps/api/src/entity-locks/entity-locks.service.ts`
- `apps/api/src/search/search.service.ts`
- `apps/api/src/settings/entity-lock-settings.controller.ts`
- `apps/api/src/settings/entity-lock-settings.service.ts`
- `apps/api/src/warehouse/warehouse-bins.controller.ts`
- `apps/api/src/warehouse/warehouse-bins.service.ts`
- `apps/api/src/warehouse/warehouse-config.service.ts`
- `apps/api/src/warehouse/warehouse.controller.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
- `apps/web/src/api/documentSearchIndex.ts`
- `apps/web/src/api/entityLockSettings.ts`
- `apps/web/src/api/entityLocks.ts`
- `apps/web/src/api/qrLabels.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/api/warehouseBins.ts`
- `apps/web/src/api/warehouseLogistics.ts`
- `apps/web/src/components/DocSlots.tsx`
- `apps/web/src/components/EntityLocks.tsx`
- `apps/web/src/components/EntityQr.tsx`
- `apps/web/src/components/ItemBins.tsx`
- `apps/web/src/components/RecordDocuments.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/SiteQr.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/CompanyRecords.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
- `apps/web/src/pages/library/Archive.tsx`
- `apps/web/src/pages/settings/DocumentSearchIndex.tsx`
- `apps/web/src/pages/settings/EntityLockSettings.tsx`
- `apps/web/src/pages/settings/QrLabelSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/WarehouseBinsSettings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `apps/web/src/styles/index.css`
- `contracts/openapi.yaml`
- `db/sql/202701021334_entity_locks_site_document.sql`
- `db/sql/1471_document_ocr_options.sql`
- `db/sql/202701021335_locks_overview.sql`
- `db/sql/202701021336_warehouse_item_bins.sql`
- `db/sql/202701021337_ui_qr_labels.sql`
- `db/sql/app_grants.sql`
- and 2 more
Tests:
- `apps/api/test/entity-locks-site-document.test.ts`
- `apps/api/test/ocr.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/api/test/warehouse-bins.test.ts`
- `apps/web/src/pages/documentSearchIndex.test.tsx`
- `apps/web/src/pages/entityLockSettings.test.tsx`
- `apps/web/src/pages/entityQr.test.tsx`
- `apps/web/src/pages/library.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/phase4b.test.tsx`
- `apps/web/src/pages/warehouseBins.test.tsx`
- `apps/web/src/pages/warehouseLogistics.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-qr-labels.md`
- `docs/reference/legacy-dashboard/GSDN_Dashboard.html`
- `docs/reference/legacy-dashboard/src/sheetjs.html`
- `docs/spec/warehouse-qr-labels.md`
