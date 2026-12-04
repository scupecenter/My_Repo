# feat: unified filter on Reconciliation and Manual items (item 8, part 

Spec note for PR #1115, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: unified filter on Reconciliation and Manual items (item 8, part 
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
- `apps/api/src/dashboard/dashboard.controller.ts`
- `apps/api/src/dashboard/project-status.service.ts`
- `apps/api/src/master-import/master-import.service.ts`
- `apps/api/src/views/filter-catalog.service.ts`
- `apps/api/src/views/saved-views.service.ts`
Web:
- `apps/web/src/api/dashboard.ts`
- `apps/web/src/api/masterImport.ts`
- `apps/web/src/pages/ManualItems.tsx`
- `apps/web/src/pages/Reconciliation.tsx`
- `apps/web/src/pages/manualItemsFilter.test.tsx`
## Tests
- `apps/web/src/pages/manualItemsFilter.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-pr-1115.md`
