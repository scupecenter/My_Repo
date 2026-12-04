# fix(web): ten main pages missing loading/error states

Spec note for PR #2632, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): ten main pages missing loading/error states
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/Assignments.tsx`
- `apps/web/src/pages/CompanyPage.tsx`
- `apps/web/src/pages/CustomRegistersHub.tsx`
- `apps/web/src/pages/Delegation.tsx`
- `apps/web/src/pages/Departments.tsx`
- `apps/web/src/pages/MyLabels.tsx`
- `apps/web/src/pages/OnlineNow.tsx`
- `apps/web/src/pages/Portal.tsx`
- `apps/web/src/pages/SecurityLog.tsx`
- `apps/web/src/pages/pagesStates.test.tsx`
## Tests
- `apps/web/src/pages/pagesStates.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-pages-states.md`
