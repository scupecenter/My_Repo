# fix(messages): page the conversation list by cursor with Show more

Spec note for PR #2681, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(messages): page the conversation list by cursor with Show more
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/msg.ts`
- `apps/web/src/pages/Messages.tsx`
- `apps/web/src/pages/messagesLoadMore.test.tsx`
## Tests
- `apps/web/src/pages/messagesLoadMore.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-threads-load-more.md`
