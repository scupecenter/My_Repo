# feat: unified filter on Library Media and Forms (item 8, part 4)

Spec note for PR #1113, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: unified filter on Library Media and Forms (item 8, part 4)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
- `apps/api/src/library/library.controller.ts`
- `apps/api/src/library/library.service.ts`
- `apps/api/src/media/media.service.ts`
- `apps/api/src/views/filter-catalog.service.ts`
Web:
- `apps/web/src/api/library.ts`
- `apps/web/src/api/media.ts`
- `apps/web/src/pages/library/Forms.tsx`
- `apps/web/src/pages/library/Media.tsx`
- `apps/web/src/pages/library/libraryFilters.test.tsx`
## Tests
- `apps/web/src/pages/library/libraryFilters.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-pr-1113.md`
