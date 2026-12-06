# feat(warehouse): receipt discrepancy reason codes

Spec note for PR #1966, extracted from the diff against its base branch (`feat/wh-b-asn`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): receipt discrepancy reason codes
- Base branch: `feat/wh-b-asn`
- Size: 23 files changed, 1205 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3470_wh_discrepancy.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /inbound/discrepancy-settings (`apps/api/src/warehouse-inbound/wh-discrepancy.controller.ts`)
- PUT /inbound/discrepancy-settings (`apps/api/src/warehouse-inbound/wh-discrepancy.controller.ts`)
- GET /inbound/discrepancy-suggest (`apps/api/src/warehouse-inbound/wh-discrepancy.controller.ts`)
- GET /inbound/discrepancies (`apps/api/src/warehouse-inbound/wh-discrepancy.controller.ts`)
- POST /inbound/discrepancies (`apps/api/src/warehouse-inbound/wh-discrepancy.controller.ts`)
- PUT /inbound/discrepancies/:id (`apps/api/src/warehouse-inbound/wh-discrepancy.controller.ts`)

## Contract paths added
- /warehouse/inbound/discrepancy-settings
- /warehouse/inbound/discrepancy-suggest
- /warehouse/inbound/discrepancies
- /warehouse/inbound/discrepancies/{id}

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited

## Strings added (key names)
- en (24): title, note, shipment_no, suggest, reason, no_variance, code, record, report, claim, cl_all, cl_open, cl_claimed, cl_resolved, empty, title_s, note_s, enabled, reasons_h, remove, reason_ph, add, readonly, confirm
- ar (24): title, note, shipment_no, suggest, reason, no_variance, code, record, report, claim, cl_all, cl_open, cl_claimed, cl_resolved, empty, title_s, note_s, enabled, reasons_h, remove, reason_ph, add, readonly, confirm

## Tests added
- discrepancy i18n (`apps/web/src/pages/warehouse/WhDiscrepancy.test.tsx`)
- has the same keys in EN and AR (`apps/web/src/pages/warehouse/WhDiscrepancy.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3470_wh_discrepancy/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/warehouse-inbound/wh-discrepancy.controller.ts`
- `apps/api/src/warehouse-inbound/wh-discrepancy.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/whDiscrepancy.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/WhDiscrepancySettings.tsx`
- `apps/web/src/pages/warehouse/WhDiscrepancyPanel.tsx`
- `contracts/openapi.yaml`
- `db/sql/3470_wh_discrepancy.sql`
Tests:
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/warehouse/WhDiscrepancy.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-wh-c-discrepancy.md`
- `docs/customer/warehouse-discrepancy.md`
- `docs/specs/wh-c-discrepancy.md`
