# feat: unified filter on the System Log (item 8, part 2)

Spec note for PR #1106, written in the verification pass from the diff against its base branch (feat/filter-field-changes). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: unified filter on the System Log (item 8, part 2)
- Base branch: `feat/filter-field-changes`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
- `apps/api/src/logs/logs.service.ts`
- `apps/api/src/views/filter-catalog.service.ts`
- `apps/api/src/views/saved-views.service.ts`
Web:
- `apps/web/src/api/logs.ts`
- `apps/web/src/pages/logs/SystemLog.tsx`
- `apps/web/src/pages/logs/systemLogFilter.test.tsx`
## Tests
- `apps/web/src/pages/logs/systemLogFilter.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-pr-1106.md`
