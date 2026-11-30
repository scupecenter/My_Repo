# FR-12 slice 2: raw <table> to shared StandardTable, coverage manifest

Base: 98 files with a raw `<table>` under apps/web/src/{pages,components} at 6214b457 (before batch 4).
Status as of batch 19 (local): 55 converted, 43 still raw = 38 in scope + 5 excluded; of the 38, 9 are assessment-needed, 29 remain to convert.

## Excluded by the owner plan (5)

| File | Reason |
| --- | --- |
| pages/Roles.tsx | Owner exclusion (plan) |
| pages/SecurityLog.tsx | Owner exclusion (plan) |
| pages/Matrix.tsx | Owner exclusion (plan) |
| pages/logs/AuditLog.tsx | Diff-only viewer, not a data table |
| pages/settings/DataQuality.tsx | Dynamic key/value rows, not a columnar table |

## Assessment needed before any change (7)

Specialized interactions must be preserved; convert only if the kit covers them without loss.

| File | What needs assessing |
| --- | --- |
| components/WideTable.tsx | Core grid implementation used by other screens |
| components/RegisterGrid.tsx | Core grid implementation |
| components/SiteMasterGrid.tsx | Core grid implementation |
| components/SiteMap.tsx | Map/grid hybrid |
| components/DocumentsGrid.tsx | Documents grid |
| components/RegisterRiskMatrix.tsx | Matrix interactions |
| components/TaskRow.tsx | Transposed Excel-like layout (owner request 2026-11-08, tasks as columns) - proposed "unsuitable" with this reason, pending review |
| components/RegisterFieldTypes.tsx | ChildListInput is a form control (the child_list field editor inside register forms): its columns come from each field's own definition, rows are draft state edited in place, and the shared table's toolbar (search/count/columns/export) has no meaning inside a form field. Proposed unsuitable: a form input, not a data table. Pending review. |
| components/RegisterViews.tsx | The register-pivot table is a cross-tab analytics view: heat-mapped cells (background intensity from the value), drill-through buttons, a per-row GroupSummary segment bar and a tfoot totals row (column totals + grand total), which the kit has no concept of. Converting would drop either the totals row or the visual encoding. Proposed unsuitable: a data-visualization pivot, not a list table. Pending review. |

## Remaining, to convert (30)

settings (6): pages/settings/Lists.tsx, pages/settings/StructureByTemplate.tsx, pages/settings/WorkflowStructure.tsx, pages/settings/CompanyDocumentTypes.tsx, pages/settings/CompanyOnboardingItems.tsx, pages/settings/studio/StudioLists.tsx (sortable headers)


dashboards (5): pages/dashboardCompare.tsx, pages/dashboardOps.tsx, pages/dashboardPhase.tsx, pages/dashboardPsTable.tsx, pages/dashboardScorecard.tsx

other pages (18): pages/Announcements.tsx, pages/Assignments.tsx, pages/DailyPlan.tsx, pages/Dashboard.tsx, pages/Delegation.tsx, pages/ManualItems.tsx, pages/NewSite.tsx, pages/Profiles.tsx, pages/Reconciliation.tsx, pages/RegisterBatch.tsx, pages/TemplateMapping.tsx, pages/Templates.tsx, pages/UserDetail.tsx, pages/Users.tsx, pages/Warehouse.tsx, pages/WarehouseLogistics.tsx, pages/Workload.tsx, pages/library/Forms.tsx

## Converted (54, batches 4-18)

components: BatchEditBar, CompanyScoreCard, pages/settings/SlaRuleAdmin.tsx converted in batch 19 (row checkboxes as a first action column with an sr-only header; the original header has no select-all)

Batch 19 additions: SlaRuleAdmin. Converted components:, DashboardShare, ExportLog, InsightPanels, InvitationsTab, NotificationPrefsSection, StageTimes, WeekCycle, WorkflowLocks
pages: AnnouncementResults, AsBuiltItems, CompaniesOnboarding, CompanyScoreRanking, ContractorPerformance, ContractorsReports, Departments, OnlineNow
pages/logs: ActivityReport, JobRuns, MailDelivery, OnlineSessions
pages/settings: AlertRules, Calendar, CustomRegisters, DashboardSettings, DataReset, DocumentLibrary, ExportSchedules, FormTemplates, GecolHlcCounts, GoalsSettings, IssueTaskMap, ItemColumns, KanbanWip, MatrixCoverage, Notifications, NumberSequences, OutboundSettings, RecycleBin, RegisterColumns, RegisterLinksPanel, RegisterStatePanel, Rules, SequenceSettings, SiteMasterColumns, SlaRules, SlaTasksPanel, StreamColumns, SystemHealth, TaskSourceRules, TeamScopeMatch, WeightSets
pages/settings/studio: StudioColumns

Kit extensions so far (all additive, existing screens unchanged): group rows (b10), ariaLabel + rowClass (b11), custom header cells head/labelNode/tall (b16), rowHandlers for drag/drop (b17).
