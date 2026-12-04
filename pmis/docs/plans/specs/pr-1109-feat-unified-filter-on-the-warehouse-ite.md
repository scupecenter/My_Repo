# feat: unified filter on the Warehouse items (item 8, part 3)

Spec note for PR #1109, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: unified filter on the Warehouse items (item 8, part 3)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
- `apps/api/src/views/filter-catalog.service.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
Web:
- `apps/web/src/api/warehouse.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/warehouseItemsFilter.test.tsx`
## Tests
- `apps/web/src/pages/warehouseItemsFilter.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-pr-1109.md`
