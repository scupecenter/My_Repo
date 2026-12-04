# feat(boards): card fields and lanes on every board

Spec note for PR #1172, written in the verification pass from the diff against its base branch (feat/group-by-lists). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(boards): card fields and lanes on every board
- Base branch: `feat/group-by-lists`
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/BoardOptions.test.tsx`
- `apps/web/src/components/BoardOptions.tsx`
- `apps/web/src/components/DailyPlanBoard.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/SitesBoard.tsx`
- `apps/web/src/components/TasksBoard.tsx`
- `apps/web/src/components/viewSwitcher.test.tsx`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Sites.tsx`
## Tests
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/BoardOptions.test.tsx`
- `apps/web/src/components/viewSwitcher.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-pr-1172.md`
