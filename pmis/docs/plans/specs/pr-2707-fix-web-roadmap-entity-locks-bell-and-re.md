# fix(web): roadmap, entity locks, bell and register read states

Spec note for PR #2707, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): roadmap, entity locks, bell and register read states
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/EntityLocks.tsx`
- `apps/web/src/components/NotificationPanel.tsx`
- `apps/web/src/components/RoadmapSection.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/readStatesComponents.test.tsx`
## Tests
- `apps/web/src/pages/readStatesComponents.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-components-states-2.md`
