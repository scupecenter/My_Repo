# B1: one contract baseline, the BOQ register wins (warehouse)

Spec note for PR #1951, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: B1: one contract baseline, the BOQ register wins (warehouse)
- Base branch: `main`
- Size: 21 files changed, 650 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3270_contract_baseline.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings (`apps/api/src/warehouse/contract-baseline.controller.ts`)
- PUT /settings (`apps/api/src/warehouse/contract-baseline.controller.ts`)

## Contract paths added
- /warehouse/contract-baseline/settings

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited

## Strings added (key names)
- en (8): contract_qty, contract_qty_boq, title, note, boq_wins, boq_wins_note, readonly, confirm
- ar (8): contract_qty, contract_qty_boq, title, note, boq_wins, boq_wins_note, readonly, confirm

## Tests added
- contract baseline (`apps/api/test/contract-baseline.test.ts`)
- is on by default (`apps/api/test/contract-baseline.test.ts`)
- an item with an approved current BOQ line takes the BOQ total; the typed quantity stays (`apps/api/test/contract-baseline.test.ts`)
- Settings > Workflow contract baseline (`apps/web/src/pages/settings/ContractBaseline.test.tsx`)
- is on by default and saves a change with a reason (`apps/web/src/pages/settings/ContractBaseline.test.tsx`)
- is read only without the edit right (`apps/web/src/pages/settings/ContractBaseline.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3270_contract_baseline/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/warehouse/contract-baseline.controller.ts`
- `apps/api/src/warehouse/contract-baseline.service.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
- `apps/web/src/api/contractBaseline.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/settings/ContractBaselineSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/3270_contract_baseline.sql`
Tests:
- `apps/api/test/contract-baseline.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/ContractBaseline.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-contract-baseline.md`
- `docs/spec/warehouse-contract-baseline.md`
