# fix(web): messages, matrix, finance hub read states and retries

Spec note for PR #2704, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): messages, matrix, finance hub read states and retries
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/Matrix.tsx`
- `apps/web/src/pages/Messages.tsx`
- `apps/web/src/pages/readStatesPages5.test.tsx`
## Tests
- `apps/web/src/pages/readStatesPages5.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-pages-states-5.md`
