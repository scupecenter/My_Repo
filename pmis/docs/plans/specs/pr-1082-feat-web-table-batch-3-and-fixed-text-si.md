# feat(web): table batch 3 and fixed text sizes to rem (TA-1, decR2-1)

Spec note for PR #1082, extracted from the diff against its base branch (`feat/table-batch-2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): table batch 3 and fixed text sizes to rem (TA-1, decR2-1)
- Base branch: `feat/table-batch-2`
- Size: 25 files changed, 78 insertions(+), 88 deletions(-)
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
- ui.new
- ui.new_preview

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- none

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/Avatar.tsx`
- `apps/web/src/components/ExportLog.tsx`
- `apps/web/src/components/FormatRulesEditor.tsx`
- `apps/web/src/components/NewBadge.tsx`
- `apps/web/src/components/NotificationPanel.tsx`
- `apps/web/src/components/Pipeline.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/SiteGantt.tsx`
- `apps/web/src/components/SiteMasterGrid.tsx`
- `apps/web/src/components/SitesTimeline.tsx`
- `apps/web/src/components/TileMap.tsx`
- `apps/web/src/pages/ContractorPerformance.tsx`
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/logs/ActivityReport.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/pages/settings/Identity.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `apps/web/src/pages/settings/TeamScopeMatch.tsx`
- `apps/web/src/styles/index.css`
Tests:
- `apps/web/src/pages/contractorPerformance.test.tsx`
- `apps/web/src/pages/templates.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-table-batch-3.md`
