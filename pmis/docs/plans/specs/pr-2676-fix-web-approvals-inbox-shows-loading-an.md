# fix(web): Approvals inbox shows loading and error states

Status (checked against main 2026-12-09): 8 of 9 points executed, 1 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- The docs fragment name for approvalsStates was not found on main (0 grep hits); `docs/changelog-fragments/2026-12-04-approvals-states.md` is unconfirmed.

Spec note for PR #2676, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): Approvals inbox shows loading and error states
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/approvalsStates.test.tsx`
## Tests
- `apps/web/src/pages/approvalsStates.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-approvals-states.md`

## Done (verified 2026-12-09)

- `apps/web/src/pages/Approvals.tsx` — present on main.
- `apps/web/src/pages/approvalsStates.test.tsx` — approvals states test present on main.
