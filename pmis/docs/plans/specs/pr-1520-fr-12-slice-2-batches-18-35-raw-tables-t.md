# FR-12 slice 2: batches 18-35, raw tables to the shared StandardTable (front end only)

Spec note for PR #1520, extracted from the diff against its base branch (`feat/fr12-tablekit-17`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-12 slice 2: batches 18-35, raw tables to the shared StandardTable (front end only)
- Base branch: `feat/fr12-tablekit-17`
- Size: 137 files changed, 3117 insertions(+), 3397 deletions(-)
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
- automation.no_runs
- automation.runs
- automation.col_time
- automation.col_fired
- automation.col_actor
- automation.system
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
- and 237 more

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
- Shared table, batch 20 (`apps/web/src/components/tableBatch20.test.tsx`)
- shows the company document types on the shared table (`apps/web/src/components/tableBatch20.test.tsx`)
- shows the company onboarding items on the shared table (`apps/web/src/components/tableBatch20.test.tsx`)
- Shared table, batch 21 (`apps/web/src/components/tableBatch21.test.tsx`)
- sets aria-sort from the screen sort state and hides the search box when the screen owns search (`apps/web/src/components/tableBatch21.test.tsx`)
- Shared table, export suppression (`apps/web/src/components/tableExportOff.test.tsx`)
- renders the standard exporter by default (`apps/web/src/components/tableExportOff.test.tsx`)
- export={false} removes the exporter entirely (no browser CSV through the converted UI) (`apps/web/src/components/tableExportOff.test.tsx`)
- As-built items on the shared table (`apps/web/src/pages/AsBuiltItems.table.test.tsx`)
- lists the items as table rows (`apps/web/src/pages/AsBuiltItems.table.test.tsx`)
- Established exports preserved, no duplicate toolbar exporter (`apps/web/src/pages/exportPreservation.test.tsx`)
- ActivityReport keeps its own CSV/XLSX buttons and gains no toolbar exporter (`apps/web/src/pages/exportPreservation.test.tsx`)
- AnnouncementResults keeps the server-route export and gains no browser CSV (`apps/web/src/pages/exportPreservation.test.tsx`)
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
- and 27 more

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
- `apps/web/src/components/PlanBaselines.tsx`
- `apps/web/src/components/RegisterGrid.tsx`
- `apps/web/src/components/SiteMap.tsx`
- `apps/web/src/components/StageTimes.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/components/WeekCycle.tsx`
- `apps/web/src/components/WorkflowLocks.tsx`
- `apps/web/src/pages/AnnouncementResults.tsx`
- `apps/web/src/pages/Announcements.tsx`
- `apps/web/src/pages/AsBuiltItems.tsx`
- `apps/web/src/pages/Assignments.tsx`
- `apps/web/src/pages/CompaniesOnboarding.tsx`
- `apps/web/src/pages/CompanyScoreRanking.tsx`
- `apps/web/src/pages/ContractorPerformance.tsx`
- `apps/web/src/pages/ContractorsReports.tsx`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/Delegation.tsx`
- `apps/web/src/pages/Departments.tsx`
- `apps/web/src/pages/ManualItems.tsx`
- `apps/web/src/pages/NewSite.tsx`
- `apps/web/src/pages/OnlineNow.tsx`
- `apps/web/src/pages/Profiles.tsx`
- `apps/web/src/pages/Reconciliation.tsx`
- `apps/web/src/pages/TemplateMapping.tsx`
- `apps/web/src/pages/Templates.tsx`
- `apps/web/src/pages/UserDetail.tsx`
- `apps/web/src/pages/Users.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
- `apps/web/src/pages/Workload.tsx`
- `apps/web/src/pages/dashboardCompare.tsx`
- `apps/web/src/pages/dashboardOps.tsx`
- `apps/web/src/pages/dashboardPhase.tsx`
- `apps/web/src/pages/dashboardPsTable.tsx`
- `apps/web/src/pages/dashboardScorecard.tsx`
- `apps/web/src/pages/dashboardStock.tsx`
- `apps/web/src/pages/library/Forms.tsx`
- `apps/web/src/pages/logs/ActivityReport.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/pages/logs/MailDelivery.tsx`
- `apps/web/src/pages/logs/OnlineSessions.tsx`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/AutomationCentre.tsx`
- `apps/web/src/pages/settings/Calendar.tsx`
- `apps/web/src/pages/settings/CompanyDocumentTypes.tsx`
- `apps/web/src/pages/settings/CompanyOnboardingItems.tsx`
- `apps/web/src/pages/settings/CustomRegisters.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/DataReset.tsx`
- `apps/web/src/pages/settings/DocumentLibrary.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- and 33 more
Tests:
- `apps/web/src/components/PlanBaselines.test.tsx`
- `apps/web/src/components/RegisterGrid.test.tsx`
- `apps/web/src/components/tableBatch14.test.tsx`
- `apps/web/src/components/tableBatch15.test.tsx`
- `apps/web/src/components/tableBatch16.test.tsx`
- `apps/web/src/components/tableBatch17.test.tsx`
- `apps/web/src/components/tableBatch20.test.tsx`
- `apps/web/src/components/tableBatch21.test.tsx`
- `apps/web/src/components/tableExportOff.test.tsx`
- `apps/web/src/pages/AsBuiltItems.table.test.tsx`
- `apps/web/src/pages/contractorPerformance.test.tsx`
- `apps/web/src/pages/dailyPlanLocks.test.tsx`
- `apps/web/src/pages/dashboardCompare.test.tsx`
- `apps/web/src/pages/dashboardOwnerAnswers.test.tsx`
- `apps/web/src/pages/exportPreservation.test.tsx`
- `apps/web/src/pages/exportSchedules.test.tsx`
- `apps/web/src/pages/gecolHlcCounts.test.tsx`
- `apps/web/src/pages/library.test.tsx`
- `apps/web/src/pages/logs/logsTable.test.tsx`
- `apps/web/src/pages/logs/p9.test.tsx`
- `apps/web/src/pages/matrixCoverage.test.tsx`
- `apps/web/src/pages/messagesAnnouncements.test.tsx`
- `apps/web/src/pages/phase3b.test.tsx`
- `apps/web/src/pages/registerCtrlZ.test.tsx`
- `apps/web/src/pages/registerInline.test.tsx`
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
- `apps/web/src/pages/studioLists.test.tsx`
- `apps/web/src/pages/templates.test.tsx`
- `apps/web/src/pages/templatesStreams.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-settings-table-11.md`
- `docs/changelog-fragments/2026-11-30-settings-table-6.md`
- `docs/changelog-fragments/2026-12-02-fr12-tablekit-13.md`
- `docs/changelog-fragments/2026-12-03-fr12-batch-17.md`
- `docs/spec/fr12-tablekit-batch-13.md`
