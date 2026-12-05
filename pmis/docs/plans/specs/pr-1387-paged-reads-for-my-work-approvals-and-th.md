# Paged reads for My Work, Approvals and the warehouse lists

Spec note for PR #1387, extracted from the diff against its base branch (`feat/cursor-lists-docs-lib-ann`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Paged reads for My Work, Approvals and the warehouse lists
- Base branch: `feat/cursor-lists-docs-lib-ann`
- Size: 11 files changed, 152 insertions(+), 40 deletions(-)
- Class: Behavior-changing: touches apps/web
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
- My Work, Approvals and the warehouse lists read in pages too (`apps/web/src/pages/cursorLists.test.tsx`)
- a My Work bucket pages with its own Load more and keeps the final count (`apps/web/src/pages/cursorLists.test.tsx`)
- the approvals inbox pages with Load more, the toolbar count stays on the server counts (`apps/web/src/pages/cursorLists.test.tsx`)
- the warehouse items table pages through its one StandardTable Load more control (`apps/web/src/pages/cursorLists.test.tsx`)
- optimisticRemove drops a decided task from every cached page and rolls back (`apps/web/src/pages/cursorLists.test.tsx`)

## Files
Code:
- `apps/web/src/api/cursorList.ts`
- `apps/web/src/api/hooks.ts`
- `apps/web/src/api/warehouse.ts`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/AsBuiltItems.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
Tests:
- `apps/web/src/pages/cursorLists.test.tsx`
- `apps/web/src/pages/warehouseP7.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-cursor-lists-work-wh.md`
