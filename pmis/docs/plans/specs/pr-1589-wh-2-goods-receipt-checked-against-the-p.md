# WH-2: goods receipt checked against the Procurement order (migration 1484)

Spec note for PR #1589, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-2: goods receipt checked against the Procurement order (migration 1484)
- Base branch: `main`
- Size: 30 files changed, 1553 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1484_po_receipt_check.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /warehouse/po-receipt-check-settings (`apps/api/src/poreceipt/po-receipt-check.controller.ts`)
- GET /settings/warehouse-po-receipt-check (`apps/api/src/poreceipt/po-receipt-check.controller.ts`)
- PUT /settings/warehouse-po-receipt-check (`apps/api/src/poreceipt/po-receipt-check.controller.ts`)
- GET /procurement/:entity_id/order-lines (`apps/api/src/registers/p4c.controller.ts`)
- PUT /procurement/:entity_id/order-lines (`apps/api/src/registers/p4c.controller.ts`)

## Contract paths added
- /registers/procurement/{entity_id}/order-lines
- /warehouse/po-receipt-check-settings
- /settings/warehouse-po-receipt-check

## Schema models added
- none

## Settings keys referenced
- common.save
- settings.audited

## Strings added (key names)
- en (24): section_registers_receipt-check, title, empty, item, name, unit, ordered, received, pending, open, add_line, remove_line, confirm_note, status_not_received, status_partially_received, status_received, status_over_received, settings_title, settings_note, enabled, check_title, order_not_found, no_lines, over_warn
- ar (24): section_registers_receipt-check, title, empty, item, name, unit, ordered, received, pending, open, add_line, remove_line, confirm_note, status_not_received, status_partially_received, status_received, status_over_received, settings_title, settings_note, enabled, check_title, order_not_found, no_lines, over_warn

## Tests added
- WH-2 PO receipt check (`apps/api/test/po-receipt-wiring.test.ts`)
- every SQL door the service calls is defined by a migration (`apps/api/test/po-receipt-wiring.test.ts`)
- every route of the controller is in the contract (`apps/api/test/po-receipt-wiring.test.ts`)
- the classes are registered in the app module (`apps/api/test/po-receipt-wiring.test.ts`)
- receipt check setting (off by default) (`apps/web/src/pages/poReceiptCheck.test.tsx`)
- is off until an admin switches it on with step-up, a reason and the version (`apps/web/src/pages/poReceiptCheck.test.tsx`)
- shows the Settings screen under Registers (`apps/web/src/pages/poReceiptCheck.test.tsx`)
- the order lines (`apps/web/src/pages/poReceiptCheck.test.tsx`)
- saves the lines of a draft order with a reason and If-Match, and derives the received status from the receipts (`apps/web/src/pages/poReceiptCheck.test.tsx`)
- shows the panel with the derived status while the switch is on, and nothing while it is off (`apps/web/src/pages/poReceiptCheck.test.tsx`)
- is read-only for an approved order (`apps/web/src/pages/poReceiptCheck.test.tsx`)
- the receipt side (`apps/web/src/pages/poReceiptCheck.test.tsx`)
- shows ordered, received and open per line, and warns (without blocking) when more came in than was ordered (`apps/web/src/pages/poReceiptCheck.test.tsx`)
- says the order is out of reach instead of showing nothing (`apps/web/src/pages/poReceiptCheck.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1484_po_receipt_check/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/poreceipt/po-receipt-check.controller.ts`
- `apps/api/src/poreceipt/po-receipt-check.service.ts`
- `apps/api/src/registers/p4c.controller.ts`
- `apps/api/src/registers/p4c.service.ts`
- `apps/web/src/api/poReceipt.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/OrderLinesPanel.tsx`
- `apps/web/src/components/ReceiptCheckPanel.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.p4c.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/PoReceiptCheckSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1484_po_receipt_check.sql`
Tests:
- `apps/api/test/po-receipt-wiring.test.ts`
- `apps/web/src/lib/unsavedGuardCoverage.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/poReceiptCheck.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-po-receipt-check.md`
- `docs/ops/po-receipt-check.md`
