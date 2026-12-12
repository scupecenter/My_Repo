# fix(warehouse): loading and error states on the flow, reorder-limits and returns screens

Spec note for PR #2627, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(warehouse): loading and error states on the flow, reorder-limits and returns screens
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/WarehouseFlow.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
- `apps/web/src/pages/warehouse.test.tsx`
## Tests
- `apps/web/src/pages/warehouse.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-wh-screen-states.md`
