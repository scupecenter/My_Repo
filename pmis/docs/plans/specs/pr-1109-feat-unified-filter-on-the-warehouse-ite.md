# feat: unified filter on the Warehouse items (item 8, part 3)

Spec note for PR #1109, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: unified filter on the Warehouse items (item 8, part 3)
- Base branch: `main`
- Size: 10 files changed, 84 insertions(+), 8 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web
- Migration: none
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
- Warehouse items: the unified filter (decision 7/8 rollout) (`apps/web/src/pages/warehouseItemsFilter.test.tsx`)
- shows the + Filter control above the item table (`apps/web/src/pages/warehouseItemsFilter.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/src/views/filter-catalog.service.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
- `apps/web/src/api/warehouse.ts`
- `apps/web/src/mocks/handlers.views.ts`
- `apps/web/src/pages/Warehouse.tsx`
Tests:
- `apps/web/src/pages/warehouseItemsFilter.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-pr-1109.md`
