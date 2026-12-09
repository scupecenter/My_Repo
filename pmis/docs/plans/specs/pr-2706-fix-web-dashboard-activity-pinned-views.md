# fix(web): dashboard activity, pinned views and stock card error states

Spec note for PR #2706, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): dashboard activity, pinned views and stock card error states
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/pages/dashboardActivity.tsx`
- `apps/web/src/pages/dashboardPins.tsx`
- `apps/web/src/pages/dashboardStock.tsx`
- `apps/web/src/pages/readStatesDashboard.test.tsx`
## Tests
- `apps/web/src/pages/readStatesDashboard.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-dashboard-cards-states.md`
