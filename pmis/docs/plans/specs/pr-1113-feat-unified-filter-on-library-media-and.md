# feat: unified filter on Library Media and Forms (item 8, part 4)

Spec note for PR #1113, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: unified filter on Library Media and Forms (item 8, part 4)
- Base branch: `main`
- Size: 14 files changed, 148 insertions(+), 17 deletions(-)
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
- Library Media and Forms: the unified filter (decision 7/8 rollout) (`apps/web/src/pages/library/libraryFilters.test.tsx`)
- Forms shows the + Filter control next to the search (`apps/web/src/pages/library/libraryFilters.test.tsx`)
- Media shows the + Filter control beside the simple filters (`apps/web/src/pages/library/libraryFilters.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/src/library/library.controller.ts`
- `apps/api/src/library/library.service.ts`
- `apps/api/src/media/media.service.ts`
- `apps/api/src/views/filter-catalog.service.ts`
- `apps/web/src/api/library.ts`
- `apps/web/src/api/media.ts`
- `apps/web/src/mocks/handlers.views.ts`
- `apps/web/src/pages/library/Forms.tsx`
- `apps/web/src/pages/library/Media.tsx`
Tests:
- `apps/web/src/pages/library/libraryFilters.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-pr-1113.md`
