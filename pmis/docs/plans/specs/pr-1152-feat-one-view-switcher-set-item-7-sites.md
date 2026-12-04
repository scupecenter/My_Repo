# feat: one view switcher set (item 7): Sites gallery/chart/pivot, Daily

Spec note for PR #1152, written in the verification pass from the diff against its base branch (feat/phone-cards-pages). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: one view switcher set (item 7): Sites gallery/chart/pivot, Daily
- Base branch: `feat/phone-cards-pages`
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/DailyPlanBoard.tsx`
- `apps/web/src/components/DatedViews.tsx`
- `apps/web/src/components/SitesInsights.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/viewSwitcher.test.tsx`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/Warehouse.tsx`
## Tests
- `apps/web/src/components/viewSwitcher.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-pr-1152.md`
