# fix(warehouse): flow/gaps/logistics screens show retriable errors and loading states

Spec note for PR #2695, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(warehouse): flow/gaps/logistics screens show retriable errors and loading states
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseFlow.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
- `apps/web/src/pages/readStatesWarehouse.test.tsx`
## Tests
- `apps/web/src/pages/readStatesWarehouse.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-warehouse-screens-states.md`
