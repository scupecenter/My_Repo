# feat(warehouse): P4 bulk retro import and variants panel

Spec note for PR #1958, extracted from the diff against its base branch (`feat/wh-p2-packing-pallets`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): P4 bulk retro import and variants panel
- Base branch: `feat/wh-p2-packing-pallets`
- Size: 21 files changed, 841 insertions(+), 204 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /inbound/import (`apps/api/src/warehouse-inbound/wh-packing.controller.ts`)

## Contract paths added
- /warehouse/inbound/import

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (23): tab_receive, title, note, file, text, check, import, created, ok, failed, bad_header, bad_row, status, errors, dry, variants, variants_note, variant_code, variant_label, variant_add, variant_none, variant_reason, variant_hidden
- ar (23): tab_receive, title, note, file, text, check, import, created, ok, failed, bad_header, bad_row, status, errors, dry, variants, variants_note, variant_code, variant_label, variant_add, variant_none, variant_reason, variant_hidden

## Tests added
- receipt import csv (`apps/web/src/pages/warehouse/WhReceiptImport.test.tsx`)
- reads a comma file with quotes (`apps/web/src/pages/warehouse/WhReceiptImport.test.tsx`)
- reads a semicolon file and keeps empty cells (`apps/web/src/pages/warehouse/WhReceiptImport.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/api/src/warehouse-inbound/wh-import.service.ts`
- `apps/api/src/warehouse-inbound/wh-packing.controller.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/whImport.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/warehouse/WhItemVariantsPanel.tsx`
- `apps/web/src/pages/warehouse/WhReceiptImport.tsx`
- `apps/web/src/pages/warehouse/csv.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/warehouse/WhReceiptImport.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-wh-p4-retro-import.md`
- `docs/customer/warehouse-retro-import.md`
- `docs/specs/wh-p4-retro-import.md`
