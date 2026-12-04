# feat(web): table batch 4 on StandardTable

Spec note for PR #1122, extracted from the diff against its base branch (`feat/table-batch-3`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): table batch 4 on StandardTable
- Base branch: `feat/table-batch-3`
- Size: 63 files changed, 813 insertions(+), 427 deletions(-)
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
- ui.new
- ui.new_preview

## Strings added (key names)
- en (23): grant, grant_title, grant_note, granted, grant_unresolved, cols_search, cols_all, cols_none, cols_count, col_group, show_cards, show_full, summary, aggregate, agg_sum, agg_avg, agg_min, agg_max, agg_count, group_by, group_none, group_hint, group_blank
- ar (23): grant, grant_title, grant_note, granted, grant_unresolved, cols_search, cols_all, cols_none, cols_count, col_group, show_cards, show_full, summary, aggregate, agg_sum, agg_avg, agg_min, agg_max, agg_count, group_by, group_none, group_hint, group_blank

## Tests added
- Access requests: one-click grant (N-045G) (`apps/web/src/components/requestAccess.test.tsx`)
- adds View on the requested module to the one profile the requester holds, then records the decision with that profile (`apps/web/src/components/requestAccess.test.tsx`)
- a requester without exactly one active profile gets no one-click grant: the dialog says to use Approve and nothing is sent (`apps/web/src/components/requestAccess.test.tsx`)
- the unopenable-modules note offers one click on its suggested profile and sends the same profile PUT (`apps/web/src/components/requestAccess.test.tsx`)
- groups the job runs by a column, folds a group and remembers the choice (`apps/web/src/pages/logs/logs.test.tsx`)
- Tables on a phone (DS-3) (`apps/web/src/pages/logs/logs.test.tsx`)
- shows the job runs as cards under 640px and lets the person open the full table (`apps/web/src/pages/logs/logs.test.tsx`)
- column chooser: search narrows the list, None keeps the pinned column, All brings everything back, drag moves a column (TA-1) (`apps/web/src/pages/tables.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/AccessRequestsPanel.tsx`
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
- `apps/web/src/components/UnopenableModulesNote.tsx`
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
- `apps/web/src/pages/Templates.tsx`
- `apps/web/src/pages/Workload.tsx`
- `apps/web/src/pages/logs/ActivityReport.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/pages/logs/OnlineSessions.tsx`
- `apps/web/src/pages/settings/Identity.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `apps/web/src/pages/settings/TeamScopeMatch.tsx`
- `apps/web/src/styles/index.css`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/web/e2e/phase3b.spec.ts`
- `apps/web/e2e/screenshotsMsg.spec.ts`
- `apps/web/src/components/requestAccess.test.tsx`
- `apps/web/src/pages/contractorPerformance.test.tsx`
- `apps/web/src/pages/logs/logs.test.tsx`
- `apps/web/src/pages/messagesAnnouncements.test.tsx`
- `apps/web/src/pages/phase3b.test.tsx`
- `apps/web/src/pages/tables.test.tsx`
- `apps/web/src/pages/templates.test.tsx`
- `apps/web/src/pages/templatesStreams.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-table-batch-1.md`
- `docs/changelog-fragments/2026-11-29-table-batch-2.md`
- `docs/changelog-fragments/2026-11-29-table-batch-3.md`
- `docs/changelog-fragments/2026-11-29-table-batch-4.md`
- `docs/changelog-fragments/2026-11-29-table-cards.md`
- `docs/changelog-fragments/2026-11-29-table-columns.md`
- `docs/changelog-fragments/2026-11-29-table-groupby.md`
- `docs/changelog-fragments/2026-11-29-table-summary.md`
- `docs/changelog-fragments/2026-12-03-n045g-one-click-grant.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
