# FR-12 slice 2 batch 17: kit row handlers; RegisterColumns (drag/drop) and GoalsSettings on shared table

Spec note for PR #1386, extracted from the diff against its base branch (`feat/fr12-tablekit-16`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-12 slice 2 batch 17: kit row handlers; RegisterColumns (drag/drop) and GoalsSettings on shared table
- Base branch: `feat/fr12-tablekit-16`
- Size: 82 files changed, 1494 insertions(+), 1287 deletions(-)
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
- common.yes
- common.no
- common.edit
- cal.date
- cal.name
- cal.name_ar
- cal.name_en
- cal.inline_need_name
- cal.kind
- users.status
- cal.tentative
- cal.confirmed
- cal.confirm
- common.remove
- cal.empty
- custreg.col_name
- custreg.col_key
- custreg.col_status
- custreg.s_hidden
- custreg.s_enabled
- custreg.s_draft
- custreg.col_columns
- custreg.col_records
- custreg.col_actions
- custreg.columns
- custreg.rename
- custreg.enable_needs
- custreg.enable
- custreg.hide
- custreg.show
- and 152 more

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- Shared table, batch 14 (`apps/web/src/components/tableBatch14.test.tsx`)
- shows the invitations on the shared table with the screen search and filter (`apps/web/src/components/tableBatch14.test.tsx`)
- Shared table, batch 15 (`apps/web/src/components/tableBatch15.test.tsx`)
- shows the personal notification prefs as a grouped shared table (`apps/web/src/components/tableBatch15.test.tsx`)
- shows the company score factors on the shared table (`apps/web/src/components/tableBatch15.test.tsx`)
- Shared table, batch 16 (`apps/web/src/components/tableBatch16.test.tsx`)
- renders custom header content and keeps the plain label for the column menu and the export (`apps/web/src/components/tableBatch16.test.tsx`)
- shows the week cycle with a header per day on the shared table (`apps/web/src/components/tableBatch16.test.tsx`)
- shows the team/scope matrix with its header cells on the shared table (`apps/web/src/components/tableBatch16.test.tsx`)
- Shared table, batch 17 (`apps/web/src/components/tableBatch17.test.tsx`)
- hands the screen the row handlers: a drag ends on the row it is dropped on (`apps/web/src/components/tableBatch17.test.tsx`)
- keeps the toolbar and rows of a settings draft table on the shared table (`apps/web/src/components/tableBatch17.test.tsx`)
- As-built items on the shared table (`apps/web/src/pages/AsBuiltItems.table.test.tsx`)
- lists the items as table rows (`apps/web/src/pages/AsBuiltItems.table.test.tsx`)
- Log screens on the shared table (`apps/web/src/pages/logs/logsTable.test.tsx`)
- lists job runs as table rows (`apps/web/src/pages/logs/logsTable.test.tsx`)
- lists deployments as table rows (`apps/web/src/pages/logs/logsTable.test.tsx`)
- lists the mail outbox as table rows (`apps/web/src/pages/logs/logsTable.test.tsx`)
- lists the activity report users as table rows (`apps/web/src/pages/logs/logsTable.test.tsx`)
- Settings screens on the shared table (`apps/web/src/pages/settings/settingsTable.test.tsx`)
- lists alert rules as table rows (`apps/web/src/pages/settings/settingsTable.test.tsx`)
- lists number sequences as table rows (`apps/web/src/pages/settings/settingsTable.test.tsx`)
- lists holidays as table rows (`apps/web/src/pages/settings/settingsTable.test.tsx`)
- Shared table, batch 11 (`apps/web/src/pages/settings/settingsTable11.test.tsx`)
- lists the Site Master columns as table rows (`apps/web/src/pages/settings/settingsTable11.test.tsx`)
- lists the stream columns as table rows (`apps/web/src/pages/settings/settingsTable11.test.tsx`)
- Shared table, batch 12 (`apps/web/src/pages/settings/settingsTable12.test.tsx`)
- shows the GECOL/HLC procurement counts as table rows (`apps/web/src/pages/settings/settingsTable12.test.tsx`)
- shows the Kanban WIP limits as table rows keeping the inputs (`apps/web/src/pages/settings/settingsTable12.test.tsx`)
- lists the form templates as table rows (`apps/web/src/pages/settings/settingsTable12.test.tsx`)
- Shared table, batch 13 (`apps/web/src/pages/settings/settingsTable13.test.tsx`)
- lists the document library as table rows (`apps/web/src/pages/settings/settingsTable13.test.tsx`)
- shows the dashboard thresholds as table rows keeping the inputs (`apps/web/src/pages/settings/settingsTable13.test.tsx`)
- shows the outbound log on the shared table (`apps/web/src/pages/settings/settingsTable13.test.tsx`)
- Settings screens on the shared table, batch 6 (`apps/web/src/pages/settings/settingsTable6.test.tsx`)
- lists the workflow versions as table rows (`apps/web/src/pages/settings/settingsTable6.test.tsx`)
- lists the matrix coverage gaps as table rows (`apps/web/src/pages/settings/settingsTable6.test.tsx`)
- lists the register states as table rows (`apps/web/src/pages/settings/settingsTable6.test.tsx`)
- lists the job health as table rows (`apps/web/src/pages/settings/settingsTable6.test.tsx`)
- Settings screens on the shared table, batch 7 (`apps/web/src/pages/settings/settingsTable7.test.tsx`)
- and 16 more

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/BatchEditBar.tsx`
- `apps/web/src/components/CompanyScoreCard.tsx`
- `apps/web/src/components/DashboardShare.tsx`
- `apps/web/src/components/ExportLog.tsx`
- `apps/web/src/components/InsightPanels.tsx`
- `apps/web/src/components/InvitationsTab.tsx`
- `apps/web/src/components/NotificationPrefsSection.tsx`
- `apps/web/src/components/StageTimes.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/components/WeekCycle.tsx`
- `apps/web/src/components/WorkflowLocks.tsx`
- `apps/web/src/pages/AnnouncementResults.tsx`
- `apps/web/src/pages/AsBuiltItems.tsx`
- `apps/web/src/pages/CompaniesOnboarding.tsx`
- `apps/web/src/pages/CompanyScoreRanking.tsx`
- `apps/web/src/pages/ContractorPerformance.tsx`
- `apps/web/src/pages/ContractorsReports.tsx`
- `apps/web/src/pages/Departments.tsx`
- `apps/web/src/pages/OnlineNow.tsx`
- `apps/web/src/pages/logs/ActivityReport.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/pages/logs/MailDelivery.tsx`
- `apps/web/src/pages/logs/OnlineSessions.tsx`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/Calendar.tsx`
- `apps/web/src/pages/settings/CustomRegisters.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/DocumentLibrary.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/FormTemplates.tsx`
- `apps/web/src/pages/settings/GecolHlcCounts.tsx`
- `apps/web/src/pages/settings/GoalsSettings.tsx`
- `apps/web/src/pages/settings/IssueTaskMap.tsx`
- `apps/web/src/pages/settings/ItemColumns.tsx`
- `apps/web/src/pages/settings/KanbanWip.tsx`
- `apps/web/src/pages/settings/MatrixCoverage.tsx`
- `apps/web/src/pages/settings/Notifications.tsx`
- `apps/web/src/pages/settings/NumberSequences.tsx`
- `apps/web/src/pages/settings/OutboundSettings.tsx`
- `apps/web/src/pages/settings/RecycleBin.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
- `apps/web/src/pages/settings/RegisterStatePanel.tsx`
- `apps/web/src/pages/settings/Rules.tsx`
- `apps/web/src/pages/settings/SequenceSettings.tsx`
- `apps/web/src/pages/settings/SiteMasterColumns.tsx`
- `apps/web/src/pages/settings/SlaTasksPanel.tsx`
- `apps/web/src/pages/settings/StreamColumns.tsx`
- `apps/web/src/pages/settings/SystemHealth.tsx`
- `apps/web/src/pages/settings/TaskSourceRules.tsx`
- `apps/web/src/pages/settings/TeamScopeMatch.tsx`
- `apps/web/src/pages/settings/studio/StudioColumns.tsx`
Tests:
- `apps/web/src/components/tableBatch14.test.tsx`
- `apps/web/src/components/tableBatch15.test.tsx`
- `apps/web/src/components/tableBatch16.test.tsx`
- `apps/web/src/components/tableBatch17.test.tsx`
- `apps/web/src/pages/AsBuiltItems.table.test.tsx`
- `apps/web/src/pages/contractorPerformance.test.tsx`
- `apps/web/src/pages/exportSchedules.test.tsx`
- `apps/web/src/pages/gecolHlcCounts.test.tsx`
- `apps/web/src/pages/logs/logsTable.test.tsx`
- `apps/web/src/pages/logs/p9.test.tsx`
- `apps/web/src/pages/matrixCoverage.test.tsx`
- `apps/web/src/pages/phase3b.test.tsx`
- `apps/web/src/pages/settings/settingsTable.test.tsx`
- `apps/web/src/pages/settings/settingsTable11.test.tsx`
- `apps/web/src/pages/settings/settingsTable12.test.tsx`
- `apps/web/src/pages/settings/settingsTable13.test.tsx`
- `apps/web/src/pages/settings/settingsTable6.test.tsx`
- `apps/web/src/pages/settings/settingsTable7.test.tsx`
- `apps/web/src/pages/settings/settingsTable8.test.tsx`
- `apps/web/src/pages/settings/settingsTable9.test.tsx`
- `apps/web/src/pages/settingsTable10.test.tsx`
- `apps/web/src/pages/studioColumns.test.tsx`
- `apps/web/src/pages/templates.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-settings-table-11.md`
- `docs/changelog-fragments/2026-11-30-settings-table-6.md`
- `docs/changelog-fragments/2026-12-02-fr12-tablekit-13.md`
- `docs/changelog-fragments/2026-12-03-fr12-batch-17.md`
- `docs/spec/fr12-tablekit-batch-13.md`
