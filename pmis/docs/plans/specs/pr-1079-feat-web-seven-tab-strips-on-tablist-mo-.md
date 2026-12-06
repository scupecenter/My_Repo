# feat(web): seven tab strips on TabList (MO-3 rollout)

Spec note for PR #1079, extracted from the diff against its base branch (`feat/motion-tabs-transitions`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): seven tab strips on TabList (MO-3 rollout)
- Base branch: `feat/motion-tabs-transitions`
- Size: 12 files changed, 66 insertions(+), 26 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- TabList adoption (MO-3) (`apps/web/src/components/tabListAdoption.test.ts`)
- has no tab strip outside TabList except the named pill strips (`apps/web/src/components/tabListAdoption.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/BatchReview.tsx`
- `apps/web/src/pages/CompanyPage.tsx`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/Delegation.tsx`
- `apps/web/src/pages/Roles.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/TemplateMapping.tsx`
Tests:
- `apps/web/src/components/tabListAdoption.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-tablist-rollout.md`
