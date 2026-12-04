# feat(warehouse): advance shipping notice (ASN)

Spec note for PR #1963, extracted from the diff against its base branch (`feat/wh-a-inspection`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): advance shipping notice (ASN)
- Base branch: `feat/wh-a-inspection`
- Size: 25 files changed, 1164 insertions(+), 18 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3450_wh_asn.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /inbound/asn-settings (`apps/api/src/warehouse-inbound/wh-asn.controller.ts`)
- PUT /inbound/asn-settings (`apps/api/src/warehouse-inbound/wh-asn.controller.ts`)
- GET /inbound/asn (`apps/api/src/warehouse-inbound/wh-asn.controller.ts`)
- GET /inbound/asn-variance (`apps/api/src/warehouse-inbound/wh-asn.controller.ts`)
- PUT /inbound/asn/:shipmentNo (`apps/api/src/warehouse-inbound/wh-asn.controller.ts`)

## Contract paths added
- /warehouse/inbound/asn-settings
- /warehouse/inbound/asn
- /warehouse/inbound/asn/{shipment_no}
- /warehouse/inbound/asn-variance

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited

## Strings added (key names)
- en (31): title, note, shipment_no, load, lines, lines_ph, reason, save, bad_line, unknown_item, item, expected, received, diff, status, st_matched, st_short, st_over, st_unexpected, st_not_received, fill, filled, none_filled, enabled, enabled_note
- ar (31): title, note, shipment_no, load, lines, lines_ph, reason, save, bad_line, unknown_item, item, expected, received, diff, status, st_matched, st_short, st_over, st_unexpected, st_not_received, fill, filled, none_filled, enabled, enabled_note

## Tests added
- asn i18n (`apps/web/src/pages/warehouse/WhAsn.test.tsx`)
- has the same keys in EN and AR (`apps/web/src/pages/warehouse/WhAsn.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3450_wh_asn/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/warehouse-inbound/wh-asn.controller.ts`
- `apps/api/src/warehouse-inbound/wh-asn.service.ts`
- `apps/api/src/warehouse-inbound/wh-inspection.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/whAsn.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/WhAsnSettings.tsx`
- `apps/web/src/pages/warehouse/WhAsnPanel.tsx`
- `apps/web/src/pages/warehouse/WhReceiptForm.tsx`
- `contracts/openapi.yaml`
- `db/sql/3450_wh_asn.sql`
Tests:
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/warehouse/WhAsn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-wh-b-asn.md`
- `docs/customer/warehouse-asn.md`
- `docs/specs/wh-b-asn.md`
