# E15b: Print / Save as PDF on Warehouse and Approvals

Spec note for PR #1108, extracted from the diff against its base branch (`feat/e15-print-pdf`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: E15b: Print / Save as PDF on Warehouse and Approvals
- Base branch: `feat/e15-print-pdf`
- Size: 24 files changed, 307 insertions(+), 29 deletions(-)
- Class: Behavior-changing: touches apps/web, contracts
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
- en (5): grant, grant_title, grant_note, granted, grant_unresolved
- ar (5): grant, grant_title, grant_note, granted, grant_unresolved

## Tests added
- print or save as PDF: menu item and settings (${c.locale}) (`apps/web/e2e/print-view.spec.ts`)
- Access requests: one-click grant (N-045G) (`apps/web/src/components/requestAccess.test.tsx`)
- adds View on the requested module to the one profile the requester holds, then records the decision with that profile (`apps/web/src/components/requestAccess.test.tsx`)
- a requester without exactly one active profile gets no one-click grant: the dialog says to use Approve and nothing is sent (`apps/web/src/components/requestAccess.test.tsx`)
- the unopenable-modules note offers one click on its suggested profile and sends the same profile PUT (`apps/web/src/components/requestAccess.test.tsx`)
- Print / Save as PDF on Warehouse and Approvals (`apps/web/src/pages/printWarehouseApprovals.test.tsx`)
- Warehouse prints the open tab (`apps/web/src/pages/printWarehouseApprovals.test.tsx`)
- Approvals prints the list (`apps/web/src/pages/printWarehouseApprovals.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/components/PageHeader.tsx`
- `apps/web/src/components/UnopenableModulesNote.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/web/e2e/print-view.spec.ts`
- `apps/web/src/components/requestAccess.test.tsx`
- `apps/web/src/pages/printWarehouseApprovals.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-print-warehouse-approvals.md`
- `docs/changelog-fragments/2026-12-03-n045g-one-click-grant.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
- `docs/customer/README.md`
- `docs/customer/print-and-pdf.md`
- `docs/ops/print-and-pdf.md`
