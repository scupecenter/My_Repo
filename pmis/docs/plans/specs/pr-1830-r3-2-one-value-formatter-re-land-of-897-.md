# R3-2: one value formatter (re-land of #897, every raw call converted)

Spec note for PR #1830, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-2: one value formatter (re-land of #897, every raw call converted)
- Base branch: `main`
- Size: 37 files changed, 146 insertions(+), 43 deletions(-)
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
- dsi.last
- dsi.never
- wps.last
- wps.never

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- the one value formatter (E2) gives exactly the output of the raw calls it replaced (`apps/web/src/lib/format.test.ts`)
- moments: same text as toLocaleString, toLocaleDateString and toLocaleTimeString for each locale and option set the screens use (`apps/web/src/lib/format.test.ts`)
- numbers: same text as toLocaleString (Arabic digits stay Arabic where the screen passes "ar") (`apps/web/src/lib/format.test.ts`)
- percent and currency follow the language the caller passes (`apps/web/src/lib/format.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CalendarFeedSection.tsx`
- `apps/web/src/components/CalendarGrid.tsx`
- `apps/web/src/components/ChartView.tsx`
- `apps/web/src/components/DashboardShare.tsx`
- `apps/web/src/components/DraftBar.tsx`
- `apps/web/src/components/HistoryDialog.tsx`
- `apps/web/src/components/MediaViewer.tsx`
- `apps/web/src/components/PrintSheet.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/SiteActivity.tsx`
- `apps/web/src/components/SiteDispatch.tsx`
- `apps/web/src/components/SiteMasterGrid.tsx`
- `apps/web/src/lib/format.ts`
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/Reconciliation.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
- `apps/web/src/pages/library/Media.tsx`
- `apps/web/src/pages/settings/Calendar.tsx`
- `apps/web/src/pages/settings/DataReset.tsx`
- `apps/web/src/pages/settings/DocumentSearchIndex.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/GecolHlcCounts.tsx`
- `apps/web/src/pages/settings/HistoricalWaiver.tsx`
- `apps/web/src/pages/settings/Imports.tsx`
- `apps/web/src/pages/settings/KanbanWip.tsx`
- `apps/web/src/pages/settings/MatrixCoverage.tsx`
- `apps/web/src/pages/settings/RecycleBin.tsx`
- `apps/web/src/pages/settings/SettingsChangeLog.tsx`
- `apps/web/src/pages/settings/WebPushSettings.tsx`
- `apps/web/src/pages/settings/studio/OldVersions.tsx`
Tests:
- `apps/web/src/lib/format.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-r3-2-value-formatter.md`
