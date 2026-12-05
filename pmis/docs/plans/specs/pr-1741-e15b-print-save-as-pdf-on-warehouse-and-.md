# E15b: Print / Save as PDF on Warehouse and Approvals (clean re-land of #1108)

Spec note for PR #1741, extracted from the diff against its base branch (`feat/e15-print-pdf`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: E15b: Print / Save as PDF on Warehouse and Approvals (clean re-land of #1108)
- Base branch: `feat/e15-print-pdf`
- Size: 9 files changed, 82 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- print or save as PDF: menu item and settings (${c.locale}) (`apps/web/e2e/print-view.spec.ts`)
- Print / Save as PDF on Warehouse and Approvals (`apps/web/src/pages/printWarehouseApprovals.test.tsx`)
- Warehouse prints the open tab (`apps/web/src/pages/printWarehouseApprovals.test.tsx`)
- Approvals prints the list (`apps/web/src/pages/printWarehouseApprovals.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/Warehouse.tsx`
Tests:
- `apps/web/e2e/print-view.spec.ts`
- `apps/web/src/pages/printWarehouseApprovals.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-print-warehouse-approvals.md`
- `docs/customer/README.md`
- `docs/customer/print-and-pdf.md`
- `docs/ops/print-and-pdf.md`
