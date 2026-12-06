# feat: unified filter on Field changes (item 8, part 1)

Spec note for PR #1093, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: unified filter on Field changes (item 8, part 1)
- Base branch: `main`
- Size: 11 files changed, 78 insertions(+), 10 deletions(-)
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
- Field changes: the unified filter (decision 7/8 rollout) (`apps/web/src/pages/logs/fieldChangesFilter.test.tsx`)
- shows the + Filter control next to the simple filters (`apps/web/src/pages/logs/fieldChangesFilter.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/src/logs/logs.service.ts`
- `apps/api/src/views/filter-catalog.service.ts`
- `apps/api/src/views/saved-views.service.ts`
- `apps/web/src/api/logs.ts`
- `apps/web/src/mocks/handlers.views.ts`
- `apps/web/src/pages/logs/FieldChanges.tsx`
Tests:
- `apps/web/src/pages/logs/fieldChangesFilter.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-filter-field-changes.md`
