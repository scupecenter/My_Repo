# L-A4: universal deep link

Spec note for PR #1213, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: L-A4: universal deep link
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RowActions.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/lib/deepLink.test.ts`
- `apps/web/src/lib/deepLink.ts`
- `apps/web/src/pages/GoLink.tsx`
## Tests
- `apps/web/src/lib/deepLink.test.ts`
## Docs
- `docs/changelog-fragments/2026-11-30-universal-deep-link.md`
- `docs/ops/universal-deep-link.md`
