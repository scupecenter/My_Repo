# feat(finance-hub): actual cost includes net advances

Spec note for PR #1052, extracted from the diff against its base branch (`feat/dash-cpi-card`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(finance-hub): actual cost includes net advances
- Base branch: `feat/dash-cpi-card`
- Size: 12 files changed, 143 insertions(+), 11 deletions(-)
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
- en (1): budget_actual_split
- ar (1): budget_actual_split

## Tests added
- finance budget report: actual = invoices + net advances (`apps/api/test/finance-budget-advances.test.ts`)
- adds the net approved advances to the site line, only for a caller who reads the Advances register (`apps/api/test/finance-budget-advances.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/finance-hub/finance-budget.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/pages/FinanceHub.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/finance-budget-advances.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-budget-actual-advances.md`
- `docs/reference/relations-map.md`
- `docs/spec/budget-actual-cost-advances.md`
