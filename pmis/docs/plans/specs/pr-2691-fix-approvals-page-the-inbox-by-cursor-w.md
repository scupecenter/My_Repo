# fix(approvals): page the inbox by cursor with Show more

Spec note for PR #2691, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(approvals): page the inbox by cursor with Show more
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/hooks.ts`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/approvalsLoadMore.test.tsx`
## Tests
- `apps/web/src/pages/approvalsLoadMore.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-approvals-load-more.md`
