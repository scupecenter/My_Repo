# WH-P1: inbound shipment fields on a warehouse receipt

Spec note for PR #1952, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-P1: inbound shipment fields on a warehouse receipt
- Base branch: `main`
- Size: 22 files changed, 1008 insertions(+), 1 deletion(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3240_wh_inbound_shipment.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings (`apps/api/src/warehouse-inbound/wh-inbound.controller.ts`)
- PUT /settings (`apps/api/src/warehouse-inbound/wh-inbound.controller.ts`)
- GET /report (`apps/api/src/warehouse-inbound/wh-inbound.controller.ts`)

## Contract paths added
- /warehouse/inbound/settings
- /warehouse/inbound/report

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited

## Strings added (key names)
- en (19): title, note, enabled, enabled_note, required, shipment_no, invoice_no, bol_awb_no, ship_date, readonly, confirm, report, summary, none, doc, date, missing, incomplete, complete
- ar (19): title, note, enabled, enabled_note, required, shipment_no, invoice_no, bol_awb_no, ship_date, readonly, confirm, report, summary, none, doc, date, missing, incomplete, complete

## Tests added
- warehouse inbound shipment fields (`apps/api/test/wh-inbound.test.ts`)
- is on by default and the six fields and the derived status exist (`apps/api/test/wh-inbound.test.ts`)
- lists the required fields that are empty (`apps/api/test/wh-inbound.test.ts`)
- the writer validates the body and needs an administrator (`apps/api/test/wh-inbound.test.ts`)
- pmis_app may run the three entry points and not the trigger function (`apps/api/test/wh-inbound.test.ts`)
- warehouse inbound settings (`apps/web/src/pages/settings/WhInbound.test.tsx`)
- is on by default with the three header fields required and an empty report (`apps/web/src/pages/settings/WhInbound.test.tsx`)
- needs the version and a reason to save, then restores the default (`apps/web/src/pages/settings/WhInbound.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3240_wh_inbound_shipment/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/warehouse-inbound/wh-inbound.controller.ts`
- `apps/api/src/warehouse-inbound/wh-inbound.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/whInbound.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/WhInboundSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/3240_wh_inbound_shipment.sql`
Tests:
- `apps/api/test/wh-inbound.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/WhInbound.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-wh-p1-inbound-shipment.md`
- `docs/customer/warehouse-inbound-shipment.md`
- `docs/specs/wh-p1-inbound-shipment.md`
