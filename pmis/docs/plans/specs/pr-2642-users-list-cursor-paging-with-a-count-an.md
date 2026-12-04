# Users list: cursor paging with a count and Show more (no silent cut at 200)

Spec note for PR #2642, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Users list: cursor paging with a count and Show more (no silent cut at 200)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/admin.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/pages/Users.tsx`
- `apps/web/src/pages/usersLoadMore.test.tsx`
## Tests
- `apps/web/src/pages/usersLoadMore.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-users-load-more.md`
