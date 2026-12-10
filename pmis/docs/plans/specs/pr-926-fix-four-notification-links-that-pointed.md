# Fix four notification links that pointed at no page

Spec note for PR #926, written in the verification pass from the diff against its base branch (feat/rv1-link-routes). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Fix four notification links that pointed at no page
- Base branch: `feat/rv1-link-routes`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/lib/notificationLink.coverage.test.ts`
- `apps/web/src/lib/x.test.ts`
- `apps/web/src/lib/x.ts`
## Tests
- `apps/web/src/lib/notificationLink.coverage.test.ts`
- `apps/web/src/lib/x.test.ts`
## Docs
