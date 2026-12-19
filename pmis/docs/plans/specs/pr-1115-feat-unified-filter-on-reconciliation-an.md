# feat: unified filter on Reconciliation and Manual items (item 8, part 5)

Spec note for PR #1115, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: unified filter on Reconciliation and Manual items (item 8, part 5)
- Base branch: `main`
- Size: 24 files changed
- Class: Behavior-changing: touches apps/api, apps/web
- Migration: 12621_pmo_unification_reconciliation (PMO linkage columns on the one central register)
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
- Manual items: the unified filter (decision 7/8 rollout) (`apps/web/src/pages/manualItemsFilter.test.tsx`)
- shows the + Filter control above the table (`apps/web/src/pages/manualItemsFilter.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/src/dashboard/dashboard.controller.ts`
- `apps/api/src/dashboard/project-status.service.ts`
- `apps/api/src/master-import/master-import.service.ts`
- `apps/api/src/views/filter-catalog.service.ts`
- `apps/api/src/views/saved-views.service.ts`
- `apps/web/src/api/dashboard.ts`
- `apps/web/src/api/masterImport.ts`
- `apps/web/src/mocks/handlers.views.ts`
- `apps/web/src/pages/ManualItems.tsx`
- `apps/web/src/pages/Reconciliation.tsx`
Tests:
- `apps/web/src/pages/manualItemsFilter.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-pr-1115.md`
