# feat(dashboard): skeleton and lazy load of cards (DB-P6)

Spec note for PR #1216, written in the verification pass from the diff against its base branch (feat/db-p4-views). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(dashboard): skeleton and lazy load of cards (DB-P6)
- Base branch: `feat/db-p4-views`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/DashViewMenu.tsx`
- `apps/web/src/components/LazyBlock.test.tsx`
- `apps/web/src/components/LazyBlock.tsx`
- `apps/web/src/lib/dashPrefs.ts`
- `apps/web/src/pages/Dashboard.tsx`
## Tests
- `apps/web/src/components/LazyBlock.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-dbp6-lazy-cards.md`
