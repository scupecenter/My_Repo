# FINAL-U1 Warehouse: standard tables everywhere

Spec note for PR #2362, written in the verification pass from the diff against its base branch (stack/final-u1-wh-base). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: FINAL-U1 Warehouse: standard tables everywhere
- Base branch: `stack/final-u1-wh-base`
- Migration: 1255_reorder_max 
- Contract (`contracts/openapi.yaml`): changed
- Strings: no change

## Files
API:
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseFlow.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
## Tests
## Docs
- `docs/changelog-fragments/2026-12-03-final-u1-warehouse-tables.md`
