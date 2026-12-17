# fix(web): reconciliation diffs error state, user/site load retries

Spec note for PR #2701, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): reconciliation diffs error state, user/site load retries
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/Reconciliation.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/UserDetail.tsx`
- `apps/web/src/pages/readStatesPages4.test.tsx`
## Tests
- `apps/web/src/pages/readStatesPages4.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-pages-states-4.md`
