# feat(ui): tool record header (WH-4)

Spec note for PR #1650, extracted from the diff against its base branch (`feat/wh4-qr-labels`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(ui): tool record header (WH-4)
- Base branch: `feat/wh4-qr-labels`
- Size: 21 files changed, 384 insertions(+), 14 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1519_ui_qr_labels.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- common.loading
- qrl.set_title
- qrl.set_note
- qrl.set_registers
- qrl.set_warehouse_hint
- qrl.set_warehouse
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (9): site, holder, last_move, header_hint, set_title, set_note, set_registers, set_warehouse, set_warehouse_hint
- ar (9): site, holder, last_move, header_hint, set_title, set_note, set_registers, set_warehouse, set_warehouse_hint

## Tests added
- qr_labels (1519): a list of register keys and a switch; anything else is refused (`apps/api/test/ui-features.test.ts`)
- tool header (`apps/web/src/components/toolLabel.test.tsx`)
- shows site, holder and the last movement (`apps/web/src/components/toolLabel.test.tsx`)
- the warehouse item labels (column, serial labels, bulk) show only when Settings > Screens > Records switches them on (`apps/web/src/pages/entityQr.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1519_ui_qr_labels/migration.sql`
- `apps/web/src/api/qrLabels.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/ToolLabel.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/settings/QrLabelSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1519_ui_qr_labels.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/toolLabel.test.tsx`
- `apps/web/src/pages/entityQr.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-qr-labels.md`
- `docs/changelog-fragments/2026-12-01-tool-label.md`
- `docs/spec/warehouse-qr-labels.md`
