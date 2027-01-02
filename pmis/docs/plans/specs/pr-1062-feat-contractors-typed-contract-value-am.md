# feat(contractors): typed contract value (amount + currency)

Spec note for PR #1062, extracted from the diff against its base branch (`feat/budget-ev-weight-tree`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(contractors): typed contract value (amount + currency)
- Base branch: `feat/budget-ev-weight-tree`
- Size: 15 files changed, 186 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1053_contract_value.sql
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
- en (2): contract_value, contract_other_cur
- ar (2): contract_value, contract_other_cur

## Tests added
- contract value (1053) (`apps/api/test/contract-value.test.ts`)
- has the Currency list with LYD, USD and EUR (`apps/api/test/contract-value.test.ts`)
- has the two register fields and the two columns (`apps/api/test/contract-value.test.ts`)
- patched the validation and the approval trigger once (`apps/api/test/contract-value.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1053_contract_value/migration.sql`
- `apps/api/src/finance-hub/finance-budget.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/pages/FinanceHub.tsx`
- `contracts/openapi.yaml`
- `db/sql/1053_contract_value.sql`
Tests:
- `apps/api/test/contract-value.test.ts`
- `apps/web/src/pages/financeHub.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-contract-value.md`
- `docs/reference/relations-map.md`
- `docs/spec/contract-value.md`
