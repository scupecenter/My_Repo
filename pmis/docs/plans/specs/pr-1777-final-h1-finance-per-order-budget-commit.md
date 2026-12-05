# FINAL-H1: finance per order (budget, committed, invoiced, advances) - clean re-land of #1229 own commits

Spec note for PR #1777, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-H1: finance per order (budget, committed, invoiced, advances) - clean re-land of #1229 own commits
- Base branch: `main`
- Size: 29 files changed, 755 insertions(+), 23 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1062_finance_cost_view.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /orders (`apps/api/src/finance-hub/finance-hub.controller.ts`)

## Contract paths added
- /finance-hub/orders

## Schema models added
- none

## Settings keys referenced
- fhs.cost_budget_title
- fhs.cost_budget_note

## Strings added (key names)
- en (32): widget_cost, cost_budget_title, cost_budget_note, ord_title, ord_note, ord_order, ord_budget, ord_committed, ord_invoiced, ord_advances, ord_remaining, ord_new, ord_new_invoice, ord_new_advance, ord_flagged, ord_flag_committed_over_budget, ord_flag_spent_over_committed, ord_flag_no_order_value, ord_none, cost_title, cost_package, cost_budget, cost_baseline, cost_committed, cost_invoiced
- ar (32): widget_cost, cost_budget_title, cost_budget_note, ord_title, ord_note, ord_order, ord_budget, ord_committed, ord_invoiced, ord_advances, ord_new, ord_new_invoice, ord_new_advance, ord_remaining, ord_flagged, ord_flag_committed_over_budget, ord_flag_spent_over_committed, ord_flag_no_order_value, ord_none, cost_title, cost_package, cost_budget, cost_baseline, cost_committed, cost_invoiced

## Tests added
- cost card (1062): the budget per package is validated against the BOQ packages, and the summary carries the derived cost (`apps/api/test/finance-hub.test.ts`)
- GR-7: a caller without the finance view gets no custody amounts, and the definer function only wraps the existing amounts rule (`apps/api/test/finance-hub.test.ts`)
- FINAL-H1: the order finance is derived and read only, one row per order with the remaining amount (`apps/api/test/finance-hub.test.ts`)
- FINAL-H1: the controls card lists each order with budget, committed, invoiced, advances and the remaining amount, the overrun in red (`apps/web/src/pages/financeHub.test.tsx`)
- shows the cost card: baseline, committed, invoiced and forecast per package, over-budget forecast marked (`apps/web/src/pages/financeHub.test.tsx`)
- FINAL-H1: an invoice opened from a Finance hub order row has the order and the open amount filled (`apps/web/src/pages/shortageDraft.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1062_finance_cost_view/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/finance-hub/finance-hub.controller.ts`
- `apps/api/src/finance-hub/finance-hub.service.ts`
- `apps/api/src/finance-hub/finance-orders.service.ts`
- `apps/web/src/api/financeHub.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/settings/FinanceHubSettings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1062_finance_cost_view.sql`
Tests:
- `apps/api/test/finance-hub.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/dashboardP2.test.tsx`
- `apps/web/src/pages/financeHub.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/shortageDraft.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-g4-cost-card.md`
- `docs/changelog-fragments/2026-11-30-finance-per-order.md`
- `docs/spec/finance-per-order-controller.md`
