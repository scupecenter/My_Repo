# ENG-5: QR labels for tools/equipment and warehouse items, scan to open

Spec note for PR #1530, extracted from the diff against its base branch (`feat/eng6-field-warehouse-outbox`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-5: QR labels for tools/equipment and warehouse items, scan to open
- Base branch: `feat/eng6-field-warehouse-outbox`
- Size: 30 files changed, 1027 insertions(+), 128 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1449_qr_labels.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /qr-labels (`apps/api/src/qr/qr-labels.controller.ts`)
- GET /settings/qr-labels (`apps/api/src/qr/qr-labels.controller.ts`)
- PUT /settings/qr-labels (`apps/api/src/qr/qr-labels.controller.ts`)

## Contract paths added
- /qr-labels
- /settings/qr-labels

## Schema models added
- none

## Settings keys referenced
- qrlabel.settings_title
- qrlabel.settings_note
- qrlabel.enabled
- qrlabel.items
- qrlabel.names
- qrlabel.size
- qrlabel.registers
- common.save
- settings.audited
- qrlabel.confirm_note

## Strings added (key names)
- en (24): section_registers_qr-labels, col, copy_hint, settings_title, settings_note, enabled, items, names, size, size_small, size_medium, size_large, registers, confirm_note, item_title, item_note, item_qr, item_scan, item_hint, rec_title, rec_note, rec_qr, rec_scan, rec_hint
- ar (24): section_registers_qr-labels, col, copy_hint, settings_title, settings_note, enabled, items, names, size, size_small, size_medium, size_large, registers, confirm_note, item_title, item_note, item_qr, item_scan, item_hint, rec_title, rec_note, rec_qr, rec_scan, rec_hint

## Tests added
- ENG-5 QR labels (`apps/api/test/qr-labels-wiring.test.ts`)
- every SQL door the service calls is defined by a migration (`apps/api/test/qr-labels-wiring.test.ts`)
- every route of the controller is in the contract (`apps/api/test/qr-labels-wiring.test.ts`)
- the classes are registered in the app module (`apps/api/test/qr-labels-wiring.test.ts`)
- scan target (`apps/web/src/pages/qrLabels.test.tsx`)
- opens a code of this application and treats anything else as a search word (`apps/web/src/pages/qrLabels.test.tsx`)
- QR labels setting (off by default) (`apps/web/src/pages/qrLabels.test.tsx`)
- is off until an admin switches it on with step-up, a reason and the version (`apps/web/src/pages/qrLabels.test.tsx`)
- shows the Settings screen (`apps/web/src/pages/qrLabels.test.tsx`)
- warehouse item label (`apps/web/src/pages/qrLabels.test.tsx`)
- shows the label button on the item row once the setting is on, and opens the sheet with the item address (`apps/web/src/pages/qrLabels.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1449_qr_labels/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/qr/qr-labels.controller.ts`
- `apps/api/src/qr/qr-labels.service.ts`
- `apps/web/src/api/qrLabels.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/QrLabel.tsx`
- `apps/web/src/components/QrLabels.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/SiteQr.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/fieldOutbox.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/settings/QrLabelsSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1449_qr_labels.sql`
Tests:
- `apps/api/test/qr-labels-wiring.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/qrLabels.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-qr-labels.md`
- `docs/ops/qr-labels.md`
