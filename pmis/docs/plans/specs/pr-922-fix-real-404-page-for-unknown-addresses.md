# fix: real 404 page for unknown addresses

Spec note for PR #922, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix: real 404 page for unknown addresses
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/pages/NotFound.test.tsx`
- `apps/web/src/pages/NotFound.tsx`
- `apps/web/src/pages/Portal.test.tsx`
## Tests
- `apps/web/src/pages/NotFound.test.tsx`
- `apps/web/src/pages/Portal.test.tsx`
## Docs
