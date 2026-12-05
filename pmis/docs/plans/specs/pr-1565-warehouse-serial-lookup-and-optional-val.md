# Warehouse: serial lookup and optional valuation (items 8 and 9, migration 1497)

Spec note for PR #1565, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Warehouse: serial lookup and optional valuation (items 8 and 9, migration 1497)
- Base branch: `main`
- Size: 35 files changed, 2063 insertions(+), 11 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1497_warehouse_valuation.sql, 1630_order_lines.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /procurement/:entity_id/lines (`apps/api/src/registers/p4c.controller.ts`)
- PUT /procurement/:entity_id/lines (`apps/api/src/registers/p4c.controller.ts`)
- GET /valuation (`apps/api/src/warehouse/warehouse.controller.ts`)
- PUT /valuation (`apps/api/src/warehouse/warehouse.controller.ts`)
- GET /serials/:serial (`apps/api/src/warehouse/warehouse.controller.ts`)

## Contract paths added
- /registers/procurement/{entity_id}/lines
- /warehouse/valuation
- /warehouse/serials/{serial}

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (57): valuation_off, not_a_receipt, serial_lookup, serial_no, serial_find, serial_hint, serial_none, serial_state_in_stock, serial_state_issued, serial_state_faulty, serial_state_scrapped, serial_state_returned_to_supplier, serial_state_other, serial_state_hint_in_stock, serial_state_hint_issued, serial_state_hint_faulty, serial_state_hint_scrapped, serial_state_hint_returned_to_supplier, serial_state_hint_other, serial_equipment, serial_custodian, serial_due, serial_no_equipment, val_title, val_hint
- ar (57): valuation_off, not_a_receipt, serial_lookup, serial_no, serial_find, serial_hint, serial_none, serial_state_in_stock, serial_state_issued, serial_state_faulty, serial_state_scrapped, serial_state_returned_to_supplier, serial_state_other, serial_state_hint_in_stock, serial_state_hint_issued, serial_state_hint_faulty, serial_state_hint_scrapped, serial_state_hint_returned_to_supplier, serial_state_hint_other, serial_equipment, serial_custodian, serial_due, serial_no_equipment, val_title, val_hint

## Tests added
- Procurement order lines (1630) (`apps/api/test/order-lines.test.ts`)
- saves and lists the lines; a kept row bumps its version; the save is validated and audited (`apps/api/test/order-lines.test.ts`)
- refuses a bad set and an order that is not approved and active (`apps/api/test/order-lines.test.ts`)
- a viewer lists but cannot save; a caller without the Procurement view gets 403 (`apps/api/test/order-lines.test.ts`)
- warehouse valuation (1497) (`apps/api/test/warehouse-valuation.test.ts`)
- is off by default and guarded like the other settings (`apps/api/test/warehouse-valuation.test.ts`)
- gives pmis_app only the two settings doors (`apps/api/test/warehouse-valuation.test.ts`)
- stores no negative unit cost (`apps/api/test/warehouse-valuation.test.ts`)
- refuses a unit cost on a document that is not a receipt, and while the setting is off (`apps/api/test/warehouse-valuation.test.ts`)
- has patched wh_create_movement once (`apps/api/test/warehouse-valuation.test.ts`)
- Warehouse receive with a Procurement order (RULE-59) (`apps/web/src/pages/warehouseOrderLines.test.tsx`)
- lists, replaces and validates the lines of an order (`apps/web/src/pages/warehouseOrderLines.test.tsx`)
- offers the approved orders and prefills the unit cost of a matching line (editable) (`apps/web/src/pages/warehouseOrderLines.test.tsx`)
- sends the named order on the receipt (`apps/web/src/pages/warehouseOrderLines.test.tsx`)
- Warehouse serial lookup and valuation (`apps/web/src/pages/warehouseValuation.test.tsx`)
- shows no value or cost column while the valuation is off, and offers the switch to the admin (`apps/web/src/pages/warehouseValuation.test.tsx`)
- turns the valuation on with a reason and then shows the value columns and the unit cost field (`apps/web/src/pages/warehouseValuation.test.tsx`)
- finds a serial and shows its state, history and Tools & Equipment record (`apps/web/src/pages/warehouseValuation.test.tsx`)
- says so when a serial is unknown (`apps/web/src/pages/warehouseValuation.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1497_warehouse_valuation/migration.sql`
- `apps/api/prisma/migrations/1630_order_lines/migration.sql`
- `apps/api/src/dashboard/warehouse-stock-card.controller.ts`
- `apps/api/src/registers/p4c.controller.ts`
- `apps/api/src/registers/p4c.service.ts`
- `apps/api/src/warehouse/valuation.ts`
- `apps/api/src/warehouse/warehouse.controller.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
- `apps/web/src/api/p4c.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/api/warehouse.ts`
- `apps/web/src/components/P4cPanels.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.p4c.ts`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/dashboardStock.tsx`
- `contracts/openapi.yaml`
- `db/sql/1497_warehouse_valuation.sql`
- `db/sql/1630_order_lines.sql`
Tests:
- `apps/api/test/order-lines.test.ts`
- `apps/api/test/warehouse-valuation.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/warehouseOrderLines.test.tsx`
- `apps/web/src/pages/warehouseValuation.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-warehouse-serial-valuation.md`
- `docs/changelog-fragments/2026-12-03-order-lines.md`
- `docs/reference/relations-map.md`
