# fix(web): task drawer shows an error with retry when the task load fails

Spec note for PR #2731, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): task drawer shows an error with retry when the task load fails
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/components/taskDrawerStates.test.tsx`
## Tests
- `apps/web/src/components/taskDrawerStates.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-task-drawer-error.md`
