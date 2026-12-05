# Register charts and pivots show money sums in the shared currency format (item 30.1)

Spec note for PR #1566, extracted from the diff against its base branch (`feat/currency-fmt`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Register charts and pivots show money sums in the shared currency format (item 30.1)
- Base branch: `feat/currency-fmt`
- Size: 9 files changed, 71 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, db
- Migration: 1417_money_columns_currency.sql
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
- ${locale}: register chart of a money column shows the currency (`apps/web/e2e/register-chart-money.spec.ts`)
- item 30.1: a summed money column shows through the shared currency formatter in the chart and the pivot, like the list cells (`apps/web/src/pages/registerChart.test.tsx`)
- Invoices page: the chart of a money column shows the currency (item 30.1) (`apps/web/src/pages/registerChart.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1417_money_columns_currency/migration.sql`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/mocks/registersData.ts`
- `db/sql/1417_money_columns_currency.sql`
Tests:
- `apps/web/e2e/register-chart-money.spec.ts`
- `apps/web/src/pages/registerChart.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-register-chart-money.md`
