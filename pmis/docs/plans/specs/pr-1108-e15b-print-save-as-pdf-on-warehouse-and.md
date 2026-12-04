# E15b: Print / Save as PDF on Warehouse and Approvals

Spec note for PR #1108, written in the verification pass from the diff against its base branch (feat/e15-print-pdf). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: E15b: Print / Save as PDF on Warehouse and Approvals
- Base branch: `feat/e15-print-pdf`
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: no change

## Files
API:
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/PageHeader.tsx`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/printWarehouseApprovals.test.tsx`
## Tests
- `apps/web/e2e/print-view.spec.ts`
- `apps/web/src/pages/printWarehouseApprovals.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-29-print-warehouse-approvals.md`
- `docs/customer/README.md`
- `docs/customer/print-and-pdf.md`
- `docs/ops/print-and-pdf.md`
