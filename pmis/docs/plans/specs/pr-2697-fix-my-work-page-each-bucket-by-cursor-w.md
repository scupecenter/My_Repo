# fix(my-work): page each bucket by cursor with Show more

Spec note for PR #2697, written in the verification pass from the diff against its base branch (feat/approvals-load-more). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(my-work): page each bucket by cursor with Show more
- Base branch: `feat/approvals-load-more`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/hooks.ts`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/myWorkLoadMore.test.tsx`
## Tests
- `apps/web/src/pages/myWorkLoadMore.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-my-work-load-more.md`
