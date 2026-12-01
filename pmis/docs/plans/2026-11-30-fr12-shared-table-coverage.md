# FR-12 slice 2: raw <table> to shared StandardTable, coverage manifest

Base: 98 files with a raw `<table>` under apps/web/src/{pages,components} at 6214b457 (before batch 4).
Status as of batch 29 (local): 70 converted, 29 still raw = 24 in scope + 5 excluded; assessments complete: 6 unsuitable with code-grounded reasons (stay raw pending review), 3 convertible (RegisterGrid, SiteMap, DocumentsGrid - planned), 18 pages/dashboards to convert, plus the Profiles grant matrix restored raw and held pending explicit authority (see Held for review). From batch 25 every conversion sets export={false} unless the screen had an established export.

## Held for review (batch 24, NOT for publication until cleared)

| Change | Prior behavior | New behavior added by the shared table | Evidence |
| --- | --- | --- | --- |
| pages/Profiles.tsx grant matrix (profile dialog, profile-grid) | Raw table in a scroll region; the only tools were the screen-owned grid search and start-from row (profile-grid-tools). No count, no column menu, no layout prefs, no export. | StandardTable toolbar still renders with search={false}: TableCount (profile-grid-count), LayoutPanel (profile-grid-layout, per-user persisted density/display), ColumnMenu (per-user persisted hide/reorder/resize under screen key "profile-grants" - an action column can be hidden while editing grants), ExportCsvButton (profile-grid-export, name profile-grants) exporting module name+key plus yes/no per action for the dialog's current draft checkbox state (unsaved edits included). | Prior: git show 76535fa8:pmis/apps/web/src/pages/Profiles.tsx lines 83-99. StandardTable toolbar: components/StandardTable.tsx the bar block (count/layout/columns/exporter render regardless of search={false}). RESOLUTION (review, 2026-12-01): the conversion was reverted in the same branch; the matrix is byte-identical to 76535fa8 again (verified against git show) and stays raw, outside conversion scope, pending explicit authority. |

Enforcement facts (checked 2026-12-01): the org-wide disable_export security lock (migrations 0290/0293) is honored by the shared exporter - ExportCsvButton disables via useDownloadGate (components/TableStandard.tsx, lib/downloadGate.ts), and the server 403s export routes. A per-screen 'export' grant check (isAdmin || hasGrant(me.data, 'export')) exists ONLY on the three log screens SecurityLog/AuditLog/SystemLog, which are excluded from conversion; StandardTable has no per-screen grant check, so a converted screen exposes in-browser CSV export of the visible view to anyone who can view the screen. Field-level visibility (profile field_rules) applies to register form fields only; no table export filters fields. Like-for-like preservation SHIPPED (export corrective, 2026-12-01): StandardTable gained the additive optional prop export={false} (default true, the standard unchanged; the org lock still applies where the exporter renders). Every converted screen that had no export before conversion now renders no toolbar exporter; screens with an established export keep exactly that export and no second one (see Export corrective below). No permission logic changes.

HOLD (parent, 2026-12-01): conversion-added exports are suppressed pending review. CORRECTIVE (same day, on the b24 branch): additive optional StandardTable prop export={false} (default true, published standard unchanged; regression coverage components/tableExportOff.test.tsx: exporter absent and not invocable when false, present with its org-lock gate when default) and export={false} set on all six batch-24 tables (Users x4, profiles list, delegations). REMAINING SWEEP (next batches, coordinated with final-review before any FR-12 merge): the 39 published-batch screens that had no export at main get export={false} too; logs/ActivityReport keeps its established browser CSV (no duplicate button); AnnouncementResults must retain its established SERVER-route export with server-side enforcement (the conversion swapped it to a UI-guard browser CSV - restore the server-route button, export={false} on the standard toolbar). New conversions (b25 on) set export={false} unless the screen had an established export.

Note: batch 24 also added the standard toolbar export to the admin lists Users (names, e-mails, department, status), users-deleted, email-changes (old and new e-mail addresses), phone-changes (phone numbers), profiles (list) and delegations (who holds which delegated rights) - the same standard toolbar as the other 61 converted screens, flagged here because these are admin/PII lists. None of these screens is in the owner exclusion set (Roles, SecurityLog, Matrix, AuditLog, DataQuality); Profiles/Users/Delegation were in the in-scope enumeration from the start.

## Excluded by the owner plan (5)

| File | Reason |
| --- | --- |
| pages/Roles.tsx | Owner exclusion (plan) |
| pages/SecurityLog.tsx | Owner exclusion (plan) |
| pages/Matrix.tsx | Owner exclusion (plan) |
| pages/logs/AuditLog.tsx | Diff-only viewer, not a data table |
| pages/settings/DataQuality.tsx | Dynamic key/value rows, not a columnar table |

## Assessments of the specialized components (batch 23, code-grounded)

Verdicts; "unsuitable" items stay raw with the reason here, pending review.

| File | Verdict | Code-grounded reason |
| --- | --- | --- |
| components/WideTable.tsx | Unsuitable (stays raw) | It IS the shared "Wide table" layout of the view switcher, not a per-screen raw table: up to 3-level colgroup sticky headers (rowSpan/colSpan), frozen # and id columns, a select-all + per-row selection model and an LTR-forced scroller. StandardTable is the list-table layout; replacing the wide-table layout with it would remove the feature, not standardize it. |
| components/SiteMasterGrid.tsx | Unsuitable (stays raw) | The purpose-built Master grid view (933 lines): task-backed cells that save through PATCH /tasks/{id} with If-Match, pivot-like structure. It is a named layout view, not a list table. |
| components/RegisterRiskMatrix.tsx | Unsuitable (stays raw) | An editable 5x5 rating board: risks are dragged between cells to re-rate through the normal edit path, Alt+arrow moves for keyboard, an unrated tray as a drop source. Cell-based drag-and-drop board, not a row/column list; the kit's row model does not fit. |
| components/TaskRow.tsx | Unsuitable (stays raw) | Owner-requested transposed Excel-like layout (2026-11-08): the site's stages and tasks side by side like one Master row, tasks as columns. A row-per-record table would invert the requested design. |
| components/RegisterFieldTypes.tsx | Unsuitable (stays raw) | ChildListInput is a form control (the child_list field editor inside register forms): its columns come from each field's own definition, rows are draft state edited in place, and the shared table's toolbar (search/count/columns/export) has no meaning inside a form field. |
| components/RegisterViews.tsx | Unsuitable (stays raw) | The register-pivot table is a cross-tab analytics view: heat-mapped cells (background intensity from the value), drill-through buttons, a per-row GroupSummary segment bar and a tfoot totals row (column totals + grand total), which the kit has no concept of. Converting would drop either the totals row or the visual encoding. |
| components/RegisterGrid.tsx | Convertible (planned) | The register's Grid view (F16): a plain records table with sticky first column, per-cell inline edit hooks, drawer open on click/Enter. Maps to StandardTable with search={false} (the list page owns the toolbar), onOpen, rowTestId reg-grid-row-<id>, preserving the editing/onStartEdit/renderEditor hooks and reg-grid-no/EvidenceDot cells. |
| components/SiteMap.tsx | Convertible (planned) | The map-list fallback table (map-list, shown when tiles/chart are off): a plain list of the visible sites (code button opens the site, name, region, light, stream, milestone, add-to-route) capped at LIST_LIMIT. Maps to StandardTable with existing props. |
| components/DocumentsGrid.tsx | Convertible (planned) | The documents status matrix (sites x document types): dynamic columns from the chosen types with per-user saved visibility (kit useTablePrefs + ColumnMenu cover this), status chips as cells, not-required marking through the normal dialog. Dynamic columns are supported since b16. |

## Remaining, to convert (18 pages/dashboards) + 3 assessed-convertible (RegisterGrid, SiteMap, DocumentsGrid) + 1 held (Profiles grant matrix)


dashboards (5): pages/dashboardCompare.tsx, pages/dashboardOps.tsx, pages/dashboardPhase.tsx, pages/dashboardPsTable.tsx, pages/dashboardScorecard.tsx

other pages (13): pages/Announcements.tsx, pages/Assignments.tsx, pages/DailyPlan.tsx, pages/Dashboard.tsx, pages/NewSite.tsx, pages/Reconciliation.tsx, pages/RegisterBatch.tsx, pages/TemplateMapping.tsx, pages/Templates.tsx, pages/UserDetail.tsx, pages/Warehouse.tsx, pages/WarehouseLogistics.tsx, pages/Workload.tsx

(Assignments, UserDetail and Announcements are additionally deferred until the export audit lands - people/permissions data.)

held (1): pages/Profiles.tsx grant matrix only (the profiles list table in the same file is converted; the module x action grant editor stays raw pending explicit authority - see Held for review)

## Converted (70, batches 4-29)

components: BatchEditBar, CompanyScoreCard, DashboardShare, ExportLog, InsightPanels, InvitationsTab, NotificationPrefsSection, StageTimes, WeekCycle, WorkflowLocks
pages: AnnouncementResults, AsBuiltItems, CompaniesOnboarding, CompanyScoreRanking, ContractorPerformance, ContractorsReports, Departments, OnlineNow
pages (batch 29): NewSite (batch 29: the drafts table - per-row action buttons stay gated on allowed_actions, status/self-approval chips, AR name row, return-note and warnings cell kept; the raw ns-drafts testid becomes the kit wrapper ns so ns-empty and ns-draft-* are unchanged; export={false} - no prior export)
pages (batch 28): WarehouseLogistics (batch 28: both tables - reorder limits keep the below-reorder flag chip and admin-gated edit, supplier returns keep the status transition buttons per row; screen-owned error alerts kept; kit empties reuse the existing wh-rl-empty/wh-rma-empty testids; export={false} on both - neither had an export)
pages (batch 27): TemplateMapping (batch 27: all three tables - the fields mapping keeps mono task/field/master columns, the line-through inactive row style via rowClass, per-row edit gated on can_edit; the role and region alias tables keep their per-kind screen/testid keys, status chips and data-status row attr; kit empties replace the alias EmptyState; export={false} on all three - none had an export)
pages (batch 26): Templates (batch 26: both tables - the catalogue keeps its group header rows via the kit group prop (tpl-group-*), the kind/version chips and the download/prefill/upload actions per row, org-lock titles intact; the upload batches keep their screen-owned status/register/stream filter selects above the table, row-open navigation via onOpen with the batch Link stopping propagation inside its cell; the raw tpl-table/batches-table testids become the kit wrappers tpl/batches (3 test refs updated); export={false} on both - neither table had an export)
pages (batch 25): ManualItems (batch 25: value/history/plan inline panels kept inside their cells, screen-owned loading/error kept, export={false}), library/Forms (batch 25: screen keeps its SavedViews + search + count toolbar via search={false}, row data-kind via rowAttrs, # index column kept, export={false})
pages (batch 24): Users (batch 24: all four tables - the main users list keeps its screen-owned status/role/+Filter row and its server search moves into the table toolbar via query/onQuery with users-search preserved, row checkboxes are a first action column with an sr-only header, and the Deleted/Email-changes/Phone-changes tabs are StandardTables with their wrapper testids users-deleted/email-changes/phone-changes unchanged), Profiles (batch 24: the profiles list only; the module x action grant matrix conversion was reverted after review - the shared toolbar would have added CSV export and per-user column persistence to the permission editor, which it never had; the matrix is byte-identical to the pre-batch state and stays raw pending explicit authority), Delegation (batch 24: the delegations list, state tabs stay above as screen chrome)
pages/logs: ActivityReport, JobRuns, MailDelivery, OnlineSessions
pages/settings: AlertRules, Calendar, CompanyDocumentTypes, CompanyOnboardingItems, CustomRegisters, DashboardSettings, DataReset, DocumentLibrary, ExportSchedules, FormTemplates, GecolHlcCounts, GoalsSettings, IssueTaskMap, ItemColumns, KanbanWip, MatrixCoverage, Notifications, NumberSequences, OutboundSettings, RecycleBin, RegisterColumns, RegisterLinksPanel, RegisterStatePanel, Rules, Lists (batch 22: catalogues master with row select via onOpen/activeId; values editor with drag/drop via rowHandlers + grip) SequenceSettings, SiteMasterColumns, SlaRuleAdmin (batch 19: row checkboxes as a first action column with an sr-only header; the original header has no select-all), SlaRules, SlaTasksPanel, StreamColumns, StructureByTemplate (both tables), SystemHealth, TaskSourceRules, TeamScopeMatch, WeightSets, WorkflowStructure (migration preview and log)
pages/settings/studio: StudioColumns, StudioLists (batch 21: sortable headers via the b16 head prop + new additive ariaSort prop; search box hidden, the Studio page owns studio-search; screen-owned sort and reorder untouched)

## Export corrective (2026-12-01, local)

Rule: a conversion must not add a capability the screen never had. The shared toolbar renders an exporter by default, so every FR-12 conversion had added browser CSV export to screens that never had one. The corrective suppresses it everywhere it was newly introduced and preserves every established export with its existing gate and path.

Units reconciled (they are different units):
- Converted FILES: 66 (batches 4-25), each now sets export={false} on every StandardTable it renders (77 call sites in total).
- Rendered TABLES (StandardTable call sites): 87 across 73 source files; 77 suppressed (the 66 converted files), 10 keep the exporter: pages/Warehouse.tsx (4, established pre-FR-12 StandardTable user) and components/SiteDocuments, SiteActivity, SiteDispatch, SiteDismantle, SiteApplicability, SiteMasterSource (1 each, the #347-era site tabs with established exports).
- Reconciliation catch: 3 call sites use screen={...} template literals instead of screen="..." (settings/DataReset, settings/RegisterColumns, settings/Lists values table) and were missed by the first sweep; fixed in the same corrective. Site counts are now line-counted per opening tag, not pattern-limited.
- Census: 66 converted + 33 raw = 99 vs the 98-file baseline: the +1 is exactly pages/Profiles.tsx, counted in BOTH sets by design (profiles list converted; the grant matrix stays a raw <table> per the hold). 66 + 33 - 1 = 98; no file added, split or lost. pages/Warehouse.tsx sits in the raw 33 (raw tables remain alongside its established StandardTables).
- Established exports preserved with their existing gates: logs/ActivityReport keeps its own report-csv (browser CSV gated by the org disable_export lock) and report-xlsx (server route) buttons - its StandardTable renders no duplicate toolbar exporter. AnnouncementResults keeps its ann-export server-route export (server-side enforcement) - its StandardTable renders no browser CSV replacement.
- Raw <table> census at HEAD: 33 files (28 in scope + 5 excluded) - unchanged by this corrective.

Suppression bookkeeping: 8 call sites were already suppressed in earlier commits (b24: Users x4, Profiles, Delegation; b25: ManualItems, library/Forms); this corrective adds the other 69 in one commit (2 special cases + 67 sweep sites). 8 + 69 = 77.

Tests: components/tableExportOff.test.tsx (exporter absent when export={false}, org-lock path intact); pages/exportPreservation.test.tsx (ActivityReport keeps report-csv/report-xlsx with no report-export; AnnouncementResults keeps ann-export with no annr-export). All suites importing a touched file pass; eslint clean; scoped typecheck shows only the 4 pre-existing TS2322 errors also present on HEAD (IssueTaskMap, Notifications, Rules, SlaTasksPanel - untouched lines).

Distribution note (v2, per review's just-in-time plan, corrected census 2026-12-01): the tip corrective stays local. PUBLISHED converted scope is larger than first mapped: batches 2 and 3 also converted screens (b2: ExportLog, ContractorPerformance, Departments, OnlineNow, OnlineSessions; b3: AnnouncementResults, AsBuiltItems - both pushed, unmerged). Prop-agnostic line census at the published b17 tip (255f2880 = remote): 62 StandardTable call sites in 58 non-test files = 10 established (Warehouse 4 + 6 site tabs) + 52 converted needing suppression (b2: 5, b3: 2, b4-b17: 45). Review's 44 undercounts by 8 (7 from the b2/b3 batches it believed unpublished, plus 1).

Slices prepared locally (publish only when a merge turn is relayed; each later head retains ancestor corrections through the stack):
- fr12-slice-b02 = 2c54fb78 (FIRST): kit export={false} prop + tableExportOff.test.tsx + 5 suppressions. Verified on its chain: tableExportOff 2 tests pass, eslint clean.
- fr12-slice-b03 = 19194c12: AnnouncementResults (ann-export server route preserved; suppression kills the weaker browser CSV) + AsBuiltItems + announcementExportPreservation.test.tsx. Verified on chain b2+slice2+b3+slice3: 24 tests pass (incl. messagesAnnouncements, AsBuiltItems.table), eslint clean.
- fr12-slice-b04 = 97268e57: ActivityReport (report-csv/report-xlsx preserved, duplicate toolbar exporter killed) + JobRuns x2 + MailDelivery + exportPreservation.test.tsx. Verified on chain: 50 tests pass (logs suites), eslint clean.
- fr12-slice-b05..b17 (07d1349b, 08579954, f52a385c, 922949af, 3d6457da, 4baff539, 5a010454, bad8dad0, a45b992d, b36e5c47, 57ebc7a1, 80897360, ad6f217d): 41 additive suppressions, per-file assertion openings==suppressed; each takes effect via the ancestor kit prop and is verified on the merged head at its push turn.
- Chains b02-b04 are locally rebased verification chains (batch commits cherry-picked over ancestor slices); at each push turn the slice commit is applied onto that branch's then-current head, which already carries the merged ancestor slices.
- Note for later reconciliation: the local tip chain keeps the combined exportPreservation.test.tsx (both tests); when b03/b04 slices merge and the local b18+ chain mains-in, the merged split versions win (dedupe then).

Distribution note: this corrective is one local tip commit; which of the stacked pushed branches receive it before their merges is a publication decision for review coordination, not for this branch to rebase independently.

Kit extensions so far (all additive, existing screens unchanged): group rows (b10), ariaLabel + rowClass (b11), custom header cells head/labelNode/tall (b16), rowHandlers for drag/drop (b17), search={false} + ariaSort for screen-owned search and sortable headers (b21).
