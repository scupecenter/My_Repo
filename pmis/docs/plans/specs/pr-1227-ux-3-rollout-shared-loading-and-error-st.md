# UX-3 rollout: shared loading and error states on every screen

Spec note for PR #1227, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: UX-3 rollout: shared loading and error states on every screen
- Base branch: `main`
- Size: 37 files changed, 88 insertions(+), 36 deletions(-)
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
- errors.generic

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- has no bare Loading line left: only two titled drawers keep the word, and every other read uses the shared states (`apps/web/src/lib/designQuality.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/ColumnDialog.tsx`
- `apps/web/src/components/DashboardShare.tsx`
- `apps/web/src/components/DocSlots.tsx`
- `apps/web/src/components/EffectiveAccessCard.tsx`
- `apps/web/src/components/EntityRelated.tsx`
- `apps/web/src/components/HistoryDialog.tsx`
- `apps/web/src/components/LegacyConversion.tsx`
- `apps/web/src/components/MediaViewer.tsx`
- `apps/web/src/components/RoadmapSection.tsx`
- `apps/web/src/components/SiteApplicability.tsx`
- `apps/web/src/components/SiteDismantle.tsx`
- `apps/web/src/components/SiteLinkedRecords.tsx`
- `apps/web/src/components/SiteMap.tsx`
- `apps/web/src/components/SiteRelationsMap.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/components/WorkflowLocks.tsx`
- `apps/web/src/components/logs/ChangeDiff.tsx`
- `apps/web/src/pages/AnnouncementResults.tsx`
- `apps/web/src/pages/CustomRegistersHub.tsx`
- `apps/web/src/pages/InviteAccept.tsx`
- `apps/web/src/pages/Matrix.tsx`
- `apps/web/src/pages/Messages.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/UserDetail.tsx`
- `apps/web/src/pages/library/Archive.tsx`
- `apps/web/src/pages/settings/CustomRegisters.tsx`
- `apps/web/src/pages/settings/DailyPlanSettings.tsx`
- `apps/web/src/pages/settings/ItemColumns.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/RegisterRulesPanel.tsx`
- `apps/web/src/pages/settings/RegisterStatePanel.tsx`
- `apps/web/src/pages/settings/StreamColumns.tsx`
Tests:
- `apps/web/src/lib/designQuality.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-ux3-loading-rollout.md`
