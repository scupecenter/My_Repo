# FR-12 slice 2: raw <table> to shared StandardTable, coverage manifest

Base: 98 files with a raw `<table>` under apps/web/src/{pages,components} at 6214b457 (before batch 4).
Status as of batch 22 (local): 61 converted, 37 still raw = 32 in scope + 5 excluded; of the 32, 9 are assessment-needed, 23 remain to convert (all in the pages/dashboards family).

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

## Remaining, to convert (23)


dashboards (5): pages/dashboardCompare.tsx, pages/dashboardOps.tsx, pages/dashboardPhase.tsx, pages/dashboardPsTable.tsx, pages/dashboardScorecard.tsx

other pages (18): pages/Announcements.tsx, pages/Assignments.tsx, pages/DailyPlan.tsx, pages/Dashboard.tsx, pages/Delegation.tsx, pages/ManualItems.tsx, pages/NewSite.tsx, pages/Profiles.tsx, pages/Reconciliation.tsx, pages/RegisterBatch.tsx, pages/TemplateMapping.tsx, pages/Templates.tsx, pages/UserDetail.tsx, pages/Users.tsx, pages/Warehouse.tsx, pages/WarehouseLogistics.tsx, pages/Workload.tsx, pages/library/Forms.tsx

## Converted (61, batches 4-22)

components: BatchEditBar, CompanyScoreCard, DashboardShare, ExportLog, InsightPanels, InvitationsTab, NotificationPrefsSection, StageTimes, WeekCycle, WorkflowLocks
pages: AnnouncementResults, AsBuiltItems, CompaniesOnboarding, CompanyScoreRanking, ContractorPerformance, ContractorsReports, Departments, OnlineNow
pages/logs: ActivityReport, JobRuns, MailDelivery, OnlineSessions
pages/settings: AlertRules, Calendar, CompanyDocumentTypes, CompanyOnboardingItems, CustomRegisters, DashboardSettings, DataReset, DocumentLibrary, ExportSchedules, FormTemplates, GecolHlcCounts, GoalsSettings, IssueTaskMap, ItemColumns, KanbanWip, MatrixCoverage, Notifications, NumberSequences, OutboundSettings, RecycleBin, RegisterColumns, RegisterLinksPanel, RegisterStatePanel, Rules, Lists (batch 22: catalogues master with row select via onOpen/activeId; values editor with drag/drop via rowHandlers + grip) SequenceSettings, SiteMasterColumns, SlaRuleAdmin (batch 19: row checkboxes as a first action column with an sr-only header; the original header has no select-all), SlaRules, SlaTasksPanel, StreamColumns, StructureByTemplate (both tables), SystemHealth, TaskSourceRules, TeamScopeMatch, WeightSets, WorkflowStructure (migration preview and log)
pages/settings/studio: StudioColumns, StudioLists (batch 21: sortable headers via the b16 head prop + new additive ariaSort prop; search box hidden, the Studio page owns studio-search; screen-owned sort and reorder untouched)

Kit extensions so far (all additive, existing screens unchanged): group rows (b10), ariaLabel + rowClass (b11), custom header cells head/labelNode/tall (b16), rowHandlers for drag/drop (b17), search={false} + ariaSort for screen-owned search and sortable headers (b21).
