# L-A7: has/has-no link filters and roll-ups

Spec note for PR #1231, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: L-A7: has/has-no link filters and roll-ups
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
- `apps/api/src/registers/p4c.controller.ts`
- `apps/api/src/registers/p4c.service.ts`
- `apps/api/src/views/filter-catalog.service.ts`
Web:
- `apps/web/src/api/p4c.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Tests
- `apps/api/test/f3-view-filters.test.ts`
- `apps/api/test/link-counts.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-30-link-filters.md`
- `docs/ops/link-filters.md`
