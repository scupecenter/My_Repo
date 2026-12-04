# WH-P2: packs, pallets, item variants, retro serials, shipment view

Spec note for PR #1956, extracted from the diff against its base branch (`feat/wh-p1-shipment-fields`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-P2: packs, pallets, item variants, retro serials, shipment view
- Base branch: `feat/wh-p1-shipment-fields`
- Size: 23 files changed, 1998 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3250_wh_inbound_packing.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /inbound/packing-settings (`apps/api/src/warehouse-inbound/wh-packing.controller.ts`)
- PUT /inbound/packing-settings (`apps/api/src/warehouse-inbound/wh-packing.controller.ts`)
- GET /inbound/shipments (`apps/api/src/warehouse-inbound/wh-packing.controller.ts`)
- GET /inbound/shipments/:entityId (`apps/api/src/warehouse-inbound/wh-packing.controller.ts`)
- GET /inbound/packing-problems (`apps/api/src/warehouse-inbound/wh-packing.controller.ts`)
- GET /items/:id/variants (`apps/api/src/warehouse-inbound/wh-packing.controller.ts`)
- PUT /items/:id/variants (`apps/api/src/warehouse-inbound/wh-packing.controller.ts`)
- GET /item-lookup (`apps/api/src/warehouse-inbound/wh-packing.controller.ts`)

## Contract paths added
- /warehouse/inbound/packing-settings
- /warehouse/inbound/shipments
- /warehouse/inbound/shipments/{entity_id}
- /warehouse/inbound/packing-problems
- /warehouse/items/{id}/variants
- /warehouse/item-lookup

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited

## Strings added (key names)
- en (24): title, note, enabled, enabled_note, retro, retro_note, types, type_ph, add_type, remove, readonly, confirm, shipments, none, doc, shipment_no, invoice_no, lines, qty, pallets, packs, no_packing, parts, retro_mark
- ar (24): title, note, enabled, enabled_note, retro, retro_note, types, type_ph, add_type, remove, readonly, confirm, shipments, none, doc, shipment_no, invoice_no, lines, qty, pallets, packs, no_packing, parts, retro_mark

## Tests added
- warehouse packing, variants and shipments (`apps/api/test/wh-packing.test.ts`)
- is on by default with retro serials allowed (`apps/api/test/wh-packing.test.ts`)
- pmis_app cannot touch the variant table and can only read the packs (`apps/api/test/wh-packing.test.ts`)
- checks the SSCC digit only for 18 digits (`apps/api/test/wh-packing.test.ts`)
- wh_create_movement and wh_on_state carry the packing patch (`apps/api/test/wh-packing.test.ts`)
- the packing writer validates the body (`apps/api/test/wh-packing.test.ts`)
- one written code means one item (`apps/api/test/wh-packing.test.ts`)
- the shipment view answers with an items list (`apps/api/test/wh-packing.test.ts`)
- warehouse packing settings (`apps/web/src/pages/settings/WhPacking.test.tsx`)
- is on by default with retro serials allowed and no shipments yet (`apps/web/src/pages/settings/WhPacking.test.tsx`)
- needs the version and a reason to save (`apps/web/src/pages/settings/WhPacking.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3250_wh_inbound_packing/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/warehouse-inbound/wh-packing.controller.ts`
- `apps/api/src/warehouse-inbound/wh-packing.service.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/whPacking.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/WhPackingSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/3250_wh_inbound_packing.sql`
Tests:
- `apps/api/test/wh-packing.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/WhPacking.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-wh-p2-packing-pallets.md`
- `docs/customer/warehouse-packing-pallets.md`
- `docs/specs/wh-p2-packing-pallets.md`
