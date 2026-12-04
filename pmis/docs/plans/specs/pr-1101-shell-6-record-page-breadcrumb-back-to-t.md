# Shell 6: record-page breadcrumb back to the list

Spec note for PR #1101, written in the verification pass from the diff against its base branch (feat/shell-saved-views). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Shell 6: record-page breadcrumb back to the list
- Base branch: `feat/shell-saved-views`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/recordBreadcrumb.test.tsx`
- `apps/web/src/lib/listMemory.test.ts`
- `apps/web/src/lib/listMemory.ts`
## Tests
- `apps/web/src/components/recordBreadcrumb.test.tsx`
- `apps/web/src/lib/listMemory.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-03-shell6-breadcrumb.md`
