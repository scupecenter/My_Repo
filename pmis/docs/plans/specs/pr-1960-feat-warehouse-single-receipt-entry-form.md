# feat(warehouse): single receipt entry form

Spec note for PR #1960, extracted from the diff against its base branch (`feat/wh-p4-retro-import`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): single receipt entry form
- Base branch: `feat/wh-p4-retro-import`
- Size: 13 files changed, 249 insertions(+), 1 deletion(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (23): title, note, doc_no, doc_date, shipment_no, invoice_no, bol_awb_no, ship_date, parent, no_parent, retro, item_code, qty, pallet_no, pallet_type, pack_no, serials, remove, add_line, save, bad_qty, unknown_item, created
- ar (23): title, note, doc_no, doc_date, shipment_no, invoice_no, bol_awb_no, ship_date, parent, no_parent, retro, item_code, qty, pallet_no, pallet_type, pack_no, serials, remove, add_line, save, bad_qty, unknown_item, created

## Tests added
- receipt form i18n (`apps/web/src/pages/warehouse/WhReceiptForm.test.tsx`)
- has the same keys in EN and AR (`apps/web/src/pages/warehouse/WhReceiptForm.test.tsx`)
- receipt form behaviour (`apps/web/src/pages/warehouse/WhReceiptForm.test.tsx`)
- renders the shipment fields and one empty line (`apps/web/src/pages/warehouse/WhReceiptForm.test.tsx`)
- rejects a quantity of zero before any lookup or save (`apps/web/src/pages/warehouse/WhReceiptForm.test.tsx`)
- rejects an item code the lookup does not know (`apps/web/src/pages/warehouse/WhReceiptForm.test.tsx`)
- saves the typed receipt and clears the line for the next one (`apps/web/src/pages/warehouse/WhReceiptForm.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/warehouse/warehouse.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/whImport.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/warehouse/WhReceiptForm.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/web/src/pages/warehouse/WhReceiptForm.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-wh-d-receipt-form.md`
- `docs/specs/wh-d-receipt-form.md`
