# feat(web): sliding tab underline and list-to-record transition (MO-3 part 2)

Spec note for PR #1021, extracted from the diff against its base branch (`feat/motion-panels`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): sliding tab underline and list-to-record transition (MO-3 part 2)
- Base branch: `feat/motion-panels`
- Size: 38 files changed, 218 insertions(+), 58 deletions(-)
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
- dq.open_site
- regcols.title

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- MO-3 sliding tab underline (`apps/web/src/components/TabList.test.tsx`)
- keeps the tabs and their roles, and wraps them in the tablist (`apps/web/src/components/TabList.test.tsx`)
- MO-3 view transition on list to record (`apps/web/src/components/TabList.test.tsx`)
- runs the plain navigation when the browser has no View Transitions (`apps/web/src/components/TabList.test.tsx`)
- uses the View Transition when allowed, and not under reduced motion (`apps/web/src/components/TabList.test.tsx`)
- RecordLink renders a normal link with the same href (`apps/web/src/components/TabList.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/web/src/components/DrawerFrame.tsx`
- `apps/web/src/components/InsightPanels.tsx`
- `apps/web/src/components/PeopleAdmin.tsx`
- `apps/web/src/components/RecordDocuments.tsx`
- `apps/web/src/components/RecordLink.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/SiteMap.tsx`
- `apps/web/src/components/SitePhaseTabs.tsx`
- `apps/web/src/components/SitesBoard.tsx`
- `apps/web/src/components/SitesTimeline.tsx`
- `apps/web/src/components/SitesWideTable.tsx`
- `apps/web/src/components/TabList.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/components/WeekCycle.tsx`
- `apps/web/src/components/WorkflowLocks.tsx`
- `apps/web/src/lib/viewTransition.ts`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/Companies.tsx`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/MyLabels.tsx`
- `apps/web/src/pages/NewSite.tsx`
- `apps/web/src/pages/RegisterBatch.tsx`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/Templates.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/dashboardOps.tsx`
- `apps/web/src/pages/library/Archive.tsx`
- `apps/web/src/pages/settings/DataQuality.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/studio/StudioLists.tsx`
- `apps/web/src/styles/motion.css`
Tests:
- `apps/web/src/components/TabList.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-mo3-tabs-transitions.md`
