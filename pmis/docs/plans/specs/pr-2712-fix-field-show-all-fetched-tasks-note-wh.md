# fix(field): show all fetched tasks, note when the server may hold more

Spec note for PR #2712, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(field): show all fetched tasks, note when the server may hold more
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/field.test.tsx`
## Tests
- `apps/web/src/pages/field.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-field-tasks-cap.md`
