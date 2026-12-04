# LS-2 B2: warehouse supplier-return statuses and quarantine-exit kinds as critical lists (migration 1418)

Spec note for PR #1525, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LS-2 B2: warehouse supplier-return statuses and quarantine-exit kinds as critical lists (migration 1418)
- Base branch: `main`
- Size: 11 files changed, 153 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1418_wh_rma_exit_lists.sql
- Contract (`contracts/openapi.yaml`): changed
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
- the fixed lists WhSupplierReturnStatus and WhQuarantineExitKind (1418, audit B2): seeded, critical, and their codes cannot be added, removed or deactivated (`apps/api/test/ui-features.test.ts`)
- warehouse supplier returns: the status filter reads the Settings list (${locale}) (`apps/web/e2e/warehouse-rma-lists.spec.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1418_wh_rma_exit_lists/migration.sql`
- `apps/web/src/mocks/handlers.lists.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
- `contracts/openapi.yaml`
- `db/sql/1418_wh_rma_exit_lists.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/warehouse-rma-lists.spec.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-wh-rma-exit-lists.md`
