# feat(web): table batch 7 on StandardTable

Spec note for PR #1176, extracted from the diff against its base branch (`feat/table-batch-6`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): table batch 7 on StandardTable
- Base branch: `feat/table-batch-6`
- Size: 74 files changed, 827 insertions(+), 672 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- common.edit
- common.remove
- ui.new
- ui.new_preview
- lists.code
- lists.name
- lists.status
- lists.critical
- lists.allow_other
- lists.multi_select
- lists.depends_on
- lists.inactive
- lists.values
- lists.used_by
- lists.none
- seq.col_key
- seq.col_for
- seq.col_pattern
- seq.col_reset
- seq.col_next
- seq.col_preview
- seq.col_active
- wh.no
- wh.yes
- outbound.log_when
- outbound.log_dest
- outbound.log_event
- outbound.log_status
- health.job
- health.outcome
- and 1 more

## Strings added (key names)
- en (18): cols_search, cols_all, cols_none, cols_count, col_group, show_cards, show_full, summary, aggregate, agg_sum, agg_avg, agg_min, agg_max, agg_count, group_by, group_none, group_hint, group_blank
- ar (18): cols_search, cols_all, cols_none, cols_count, col_group, show_cards, show_full, summary, aggregate, agg_sum, agg_avg, agg_min, agg_max, agg_count, group_by, group_none, group_hint, group_blank

## Tests added
- groups the job runs by a column, folds a group and remembers the choice (`apps/web/src/pages/logs/logs.test.tsx`)
- Tables on a phone (DS-3) (`apps/web/src/pages/logs/logs.test.tsx`)
- shows the job runs as cards under 640px and lets the person open the full table (`apps/web/src/pages/logs/logs.test.tsx`)
- table batch 7 uses StandardTable (`apps/web/src/pages/tableBatch7.test.ts`)
- column chooser: search narrows the list, None keeps the pinned column, All brings everything back, drag moves a column (TA-1) (`apps/web/src/pages/tables.test.tsx`)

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
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/components/TileMap.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/AnnouncementResults.tsx`
- `apps/web/src/pages/Announcements.tsx`
- `apps/web/src/pages/ContractorPerformance.tsx`
- `apps/web/src/pages/Delegation.tsx`
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/OnlineNow.tsx`
- `apps/web/src/pages/Reconciliation.tsx`
- `apps/web/src/pages/SecurityLog.tsx`
- `apps/web/src/pages/TemplateMapping.tsx`
- `apps/web/src/pages/Templates.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
- `apps/web/src/pages/Workload.tsx`
- `apps/web/src/pages/logs/ActivityReport.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/pages/logs/MailDelivery.tsx`
- `apps/web/src/pages/logs/OnlineSessions.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/Identity.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `apps/web/src/pages/settings/Lists.tsx`
- `apps/web/src/pages/settings/MatrixCoverage.tsx`
- `apps/web/src/pages/settings/NumberSequences.tsx`
- `apps/web/src/pages/settings/OutboundSettings.tsx`
- `apps/web/src/pages/settings/RecycleBin.tsx`
- `apps/web/src/pages/settings/SystemHealth.tsx`
- `apps/web/src/pages/settings/TeamScopeMatch.tsx`
- `apps/web/src/styles/index.css`
Tests:
- `apps/web/e2e/phase3b.spec.ts`
- `apps/web/e2e/screenshotsMsg.spec.ts`
- `apps/web/src/pages/contractorPerformance.test.tsx`
- `apps/web/src/pages/exportSchedules.test.tsx`
- `apps/web/src/pages/logs/logs.test.tsx`
- `apps/web/src/pages/matrixCoverage.test.tsx`
- `apps/web/src/pages/messagesAnnouncements.test.tsx`
- `apps/web/src/pages/phase3b.test.tsx`
- `apps/web/src/pages/tableBatch7.test.ts`
- `apps/web/src/pages/tables.test.tsx`
- `apps/web/src/pages/templates.test.tsx`
- `apps/web/src/pages/templatesStreams.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-table-batch-1.md`
- `docs/changelog-fragments/2026-11-29-table-batch-2.md`
- `docs/changelog-fragments/2026-11-29-table-batch-3.md`
- `docs/changelog-fragments/2026-11-29-table-batch-4.md`
- `docs/changelog-fragments/2026-11-29-table-batch-5.md`
- `docs/changelog-fragments/2026-11-29-table-batch-6.md`
- `docs/changelog-fragments/2026-11-29-table-batch-7.md`
- `docs/changelog-fragments/2026-11-29-table-cards.md`
- `docs/changelog-fragments/2026-11-29-table-columns.md`
- `docs/changelog-fragments/2026-11-29-table-groupby.md`
- `docs/changelog-fragments/2026-11-29-table-summary.md`
