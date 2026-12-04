# fix(web): users/groups screens states + group-membership refresh breadth

Spec note for PR #2625, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): users/groups screens states + group-membership refresh breadth
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/api/admin.ts`
- `apps/web/src/pages/Groups.tsx`
- `apps/web/src/pages/Users.tsx`
- `apps/web/src/pages/usersGroupsStates.test.tsx`
## Tests
- `apps/web/src/pages/usersGroupsStates.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-users-groups-states.md`
