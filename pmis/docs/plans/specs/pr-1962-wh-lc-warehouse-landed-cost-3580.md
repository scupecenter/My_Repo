# WH-LC: warehouse landed cost (3580)

Spec note for PR #1962, extracted from the diff against its base branch (`feat/wh-p4-retro-import`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-LC: warehouse landed cost (3580)
- Base branch: `feat/wh-p4-retro-import`
- Size: 24 files changed, 2228 insertions(+), 4 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3580_wh_landed_cost.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /inbound/landed-cost-settings (`apps/api/src/warehouse-inbound/wh-landed.controller.ts`)
- PUT /inbound/landed-cost-settings (`apps/api/src/warehouse-inbound/wh-landed.controller.ts`)
- GET /inbound/shipments/:entityId/landed-cost (`apps/api/src/warehouse-inbound/wh-landed.controller.ts`)
- PUT /inbound/shipments/:entityId/costs (`apps/api/src/warehouse-inbound/wh-landed.controller.ts`)
- POST /inbound/shipments/:entityId/costs/recompute (`apps/api/src/warehouse-inbound/wh-landed.controller.ts`)
- PUT /inbound/lines/:lineId/landed-override (`apps/api/src/warehouse-inbound/wh-landed.controller.ts`)
- PUT /items/:id/weight (`apps/api/src/warehouse-inbound/wh-landed.controller.ts`)
- GET /inbound/stock-valuation (`apps/api/src/warehouse-inbound/wh-landed.controller.ts`)
- GET /inbound/landed-finance (`apps/api/src/warehouse-inbound/wh-landed.controller.ts`)

## Contract paths added
- /warehouse/inbound/landed-cost-settings
- /warehouse/inbound/shipments/{entity_id}/landed-cost
- /warehouse/inbound/shipments/{entity_id}/costs
- /warehouse/inbound/shipments/{entity_id}/costs/recompute
- /warehouse/inbound/lines/{line_id}/landed-override
- /warehouse/items/{id}/weight
- /warehouse/inbound/stock-valuation
- /warehouse/inbound/landed-finance

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited

## Strings added (key names)
- en (56): title, note, enabled, enabled_note, method, method_value, method_qty, method_weight, method_value_note, method_qty_note, method_weight_note, currency, kinds, kind_ph, add_kind, remove, readonly, confirm, shipment, none, pick, kind, amount, invoice, no_invoice
- ar (56): title, note, enabled, enabled_note, method, method_value, method_qty, method_weight, method_value_note, method_qty_note, method_weight_note, currency, kinds, kind_ph, add_kind, remove, readonly, confirm, shipment, none, pick, kind, amount, invoice, no_invoice

## Tests added
- warehouse landed cost (`apps/api/test/wh-landed.test.ts`)
- is off by default and allocates by value (`apps/api/test/wh-landed.test.ts`)
- pmis_app can read the cost table but not write it, and the doors are granted (`apps/api/test/wh-landed.test.ts`)
- the settings writer validates the body (`apps/api/test/wh-landed.test.ts`)
- refuses cost lines while the switch is off (`apps/api/test/wh-landed.test.ts`)
- posting readers: valuation uses the order price while posting is off, finance lists nothing without costs (`apps/api/test/wh-landed.test.ts`)
- warehouse landed cost settings (`apps/web/src/pages/settings/WhLanded.test.tsx`)
- is off by default and allocates by value (`apps/web/src/pages/settings/WhLanded.test.tsx`)
- needs a valid body, the version and a reason (`apps/web/src/pages/settings/WhLanded.test.tsx`)
- refuses cost lines while the switch is off (`apps/web/src/pages/settings/WhLanded.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3580_wh_landed_cost/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/warehouse-inbound/wh-landed.controller.ts`
- `apps/api/src/warehouse-inbound/wh-landed.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/whLanded.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/browser.ts`
- `apps/web/src/mocks/handlers.whLanded.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/server.ts`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/WhLandedSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/3580_wh_landed_cost.sql`
Tests:
- `apps/api/test/wh-landed.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/WhLanded.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-wh-lc-landed-cost.md`
- `docs/ops/wh-landed-cost.md`
- `docs/specs/wh-lc-landed-cost.md`
