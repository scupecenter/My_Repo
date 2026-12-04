# ChooserSelect: data-driven selects in Settings, slice 1 (as-built)

As-built record of draft PR #1862 (branch `feat/select-chooser-settings-1-r`), written from the code at head db2a37283. The branch is stacked on #1861 (`feat/e3-chooser-base-r`) and contains it; this document covers only what #1862 adds on top.

## What this branch adds

- `apps/web/src/components/ui/ChooserSelect.tsx`: a single-choice field for a data-driven list, drawn by the one `Chooser` of #1861. Its props deliberately mirror a select element (`value`, `onChange` receiving the picked id, `options`, `placeholder`), so a screen swaps a `Select` for it without changing what it saves. `noneLabel` is drawn as a first option with the empty id where a "none" choice is allowed. Fixed short lists (a handful of known values) keep the plain `Select`; that split is stated in the component comment.
- Exported from `components/ui/index.ts`.
- Rollout, slice 1: five Settings screens move their data-driven selects to `ChooserSelect` - `DataQuality` (the region picker), `MatrixCoverage`, `RecycleBin`, `RegisterLinksPanel`, `StaffVisibility`.
- Tests: new `components/ui/chooserSelect.test.tsx`; the existing `pages/matrixCoverage.test.tsx` and `pages/recycleBin.test.tsx` are updated to the Chooser interaction.

## Unfinished at this head

- This is slice 1 only. The DS-4 stage-2b note (see `docs/spec/ds4-e3-one-choice-controls.md`, the HANDOVER entry of 2026-11-29) counts about 246 data-driven native selects on 115 screens to move to the Chooser; five screens are converted here, the rest remain on `Select`.
- Everything listed as unfinished in the base branch carries over, including the 37 raw `<select` elements that the new lint rule flags.

# Slice 2 (rollout PR A): general settings screens

As-built record of rollout PR A (branch `feat/select-chooser-rollout-a`), stacked on #1862. It moves every remaining data-driven select on these screens to `ChooserSelect`; fixed short lists keep the plain `Select`, unchanged.

- `Chooser` and `ChooserSelect` gain an optional `disabled` prop, drawn as a disabled input that does not open (needed by locked choices, for example the kind of a saved alert rule and the list-column picker before a register is chosen).
- `settings/AlertRules.tsx`: kind, module, register (three conditional variants), date field and KPI become `ChooserSelect`. The comparison operator and auto-snag scope keep `Select` (fixed lists). Two raw `<select` stragglers on this screen move with it: the result_failed register becomes `ChooserSelect`, the auto-snag scope becomes the shared `Select`.
- `settings/DeriveRules.tsx`: target register, source register, source field (the external-party entry stays its first option) and link field become `ChooserSelect`.
- `settings/GecolOrderWarnings.tsx`: the add-step picker and the billing-after field become `ChooserSelect`.
- `settings/GoalsSettings.tsx`: metric and region become `ChooserSelect`; the period keeps `Select` (fixed list).
- `settings/HomeScreenCard.tsx`: the home-screen picker (choices come from the signed-in user's navigation) becomes `ChooserSelect`.
- `settings/IssueTaskMap.tsx`: category and blocker reason become `ChooserSelect`.
- `settings/Lists.tsx`: the bind-panel register and field pickers and the parent-list / parent-value fields become `ChooserSelect`; value type and status keep `Select` (fixed lists).
- `settings/PmSchedulesSettings.tsx`: the register and template-field pickers become `ChooserSelect`; the unit keeps `Select` (fixed list).
- `settings/MatrixCoverage.tsx`: the module filter becomes `ChooserSelect`.
- `settings/MatrixSimulate.tsx`: the site and what-to-check pickers become `ChooserSelect`; the task/register kind keeps `Select` (fixed list).
- `settings/MeasureRuleEditor.tsx`: the milestone plan becomes `ChooserSelect`; the rule method keeps `Select` (fixed list).
- Tests updated to the Chooser interaction (open, then click the option): `settings/AlertRules.test.tsx`, `settings/Lists.panels.test.tsx`, `pages/p4c.test.tsx`, `pages/matrixSimulate.test.tsx`.

## Unfinished at this head

- The remaining groups of the rollout (settings rules/studio/workflow, register and grid screens, sites/tasks/warehouse, dashboard/people/library) stay on `Select` for their data-driven lists and land as rollout PRs B to E.
- Everything listed as unfinished in the base branches carries over, including the raw `<select` elements outside the screens above.

# Slice 3 (rollout PR B): settings rules, studio and workflow screens

As-built record of rollout PR B (branch `feat/select-chooser-rollout-b`), stacked on rollout PR A. Data-driven selects on these screens move to `ChooserSelect`; fixed short lists keep the plain `Select`, unchanged.

- `settings/SlaRules.tsx`: the start-event picker (grouped: tasks, milestones, gates, drawn as Chooser groups) and the override region become `ChooserSelect`. The calendar (a single fixed value), end event and override scenario keep `Select` (fixed lists).
- `settings/TaskSourceRules.tsx`: the per-row date field and the new-rule register, task, date field and condition field become `ChooserSelect`.
- `settings/WeightSets.tsx`: the base set for a new draft becomes `ChooserSelect`; the set code keeps `Select` (fixed list).
- `settings/WorkflowStructure.tsx`: the migration from-version becomes `ChooserSelect`.
- `settings/studio/StudioAdd.tsx`: milestone, comes-after, comes-before, place-after and gate-after become `ChooserSelect`; the SLA start keeps `Select` (fixed list).
- `settings/studio/StudioAddColumn.tsx`: after-position, list, task and site-field become `ChooserSelect`; column type and input key keep `Select` (fixed lists).
- `settings/studio/StudioColumns.tsx`: the list for a list column becomes `ChooserSelect`; the column type keeps `Select` (fixed list).
- `settings/studio/StudioForms.tsx`: the task's milestone, parallel-task picker, gate-from and gate-to become `ChooserSelect`. The "move to milestone" action now focuses the Chooser input by its test id; the locked milestone chooser keeps the native select's disabled-reason tooltip through the ChooserSelect `tip` prop (the input's title falls back to the label when the choice is editable).
- `settings/studio/StudioLists.tsx`: the milestone filter becomes `ChooserSelect`; the status filter keeps `Select` (fixed list).
- `settings/wf/Conditions.tsx`: the date-reference task and the condition reference (task and milestone variants) become `ChooserSelect`; date kind, date field and condition type keep `Select` (fixed lists).
- `settings/wf/Forms.tsx`: the site-lock region and stream become `ChooserSelect`.
- `settings/SlaTasksPanel.tsx`, `settings/StaffVisibility.tsx`, `settings/StructurePolicyCard.tsx`: checked and left unchanged - their selects are fixed short lists (StaffVisibility already picks roles and groups through `ChooserSelect`).
- Tests updated to the Chooser interaction: `pages/phase3b.test.tsx`, `pages/studio.test.tsx`, `pages/studioColumns.test.tsx`, `pages/studioLists.test.tsx`, `settings/TaskSourceRules.test.tsx`.

## Unfinished at this head

- Register and grid screens, sites/tasks/warehouse, and dashboard/people/library stay on `Select` for their data-driven lists and land as rollout PRs C to E.
- Everything listed as unfinished in the base branches carries over, including the raw `<select` elements outside the screens above.

# Slice 4 (rollout PR C): register and grid screens

As-built record of rollout PR C (branch `feat/select-chooser-rollout-c`), stacked on rollout PR B. Data-driven selects on these screens move to `ChooserSelect`; fixed short lists keep the plain `Select`, unchanged.

- `components/ColumnDialog.tsx`: link-to, section, list-pick and the two formula pickers become `ChooserSelect`; column type and formula operator keep `Select` (fixed lists).
- `pages/Register.tsx`: the column-lock picker and the layout-panel pickers (chart axis/measure, pivot rows/columns/measure, calendar field, board-by) become `ChooserSelect`; chart kind and board lane keep `Select` (fixed lists).
- `components/RegisterDrawer.tsx`: the triage duplicate picker, record type and contractor become `ChooserSelect` (the contractor options moved to a top-level helper for readability).
- `components/SavedViews.tsx`: folder, view (drawn as Mine / Shared-with-me Chooser groups) and recent-filters become `ChooserSelect`; the folder and recent hint tooltips are kept through the ChooserSelect `tip` prop.
- `components/FilterBuilder.tsx`: the condition field (with the not-in-the-list fallback option) and the single-value enum picker become `ChooserSelect`. The MULTI-value enum picker stays a native `Select multiple` (ChooserSelect is single-choice; a multi-value chooser is a separate proposal, scoped exception). Operator, bool and date-kind pickers keep `Select` (fixed lists).
- `components/BulkSetFieldDialog.tsx`: the field picker becomes `ChooserSelect`.
- `components/FindReplaceDialog.tsx`: the field picker becomes `ChooserSelect`.
- `components/FormatRulesEditor.tsx`: the column and the enum value pickers become `ChooserSelect`; operator and scope keep `Select` (fixed lists).
- `components/RegisterFieldTypes.tsx`: the record-file picker (keeps the missing-file fallback option) and the child-list cell list picker become `ChooserSelect`.
- `components/RegisterFields.tsx`: the record-field list picker becomes `ChooserSelect`; its validation wiring (`id`, `aria-invalid`, `aria-describedby` for the field error) is kept through new additive passthrough props on `ChooserSelect`/`Chooser` (covered by unit tests in `components/ui/chooserSelect.test.tsx`).
- `components/TaskRegisterFields.tsx`: the register-field list editor becomes `ChooserSelect`.
- Scoped exceptions, unchanged: `components/InlineCell.tsx` and `components/WideTable.tsx` list editors keep the native `Select` - their Enter-commits/Escape-cancels and blur-commit semantics ride on native-select keyboard behavior that the Chooser intercepts (its Enter/Escape stop propagation), so a swap would change the edit contract; a chooser for inline grid editing is a separate design question. The FilterBuilder multi-value picker above is the third exception.
- `components/UnifiedFilter.tsx`: checked and left unchanged - its only select (the relation operator) is a fixed short list.
- Tests updated to the Chooser interaction: `pages/registers.test.tsx`, `pages/registersRealShapes.test.tsx`, `pages/permitsP11.test.tsx`, `pages/p4c.test.tsx`, `pages/hlcProcurement.test.tsx`, `pages/registerActivityBulk.test.tsx`, `pages/filterBuilder.test.tsx`, `pages/savedViews.test.tsx`, `pages/savedViewsSiteMaster.test.tsx`, `pages/registerLayouts.test.tsx`, `pages/logs/logs.test.tsx`, `pages/w8Display.test.tsx`, `components/RegisterFieldsScan.test.tsx`, `components/findReplaceDialog.test.tsx`, `components/filterBuilderSearch.test.tsx`, `components/ui/chooserSelect.test.tsx`. Chooser option queries at screen level must scope by the option test id (`${testid}-opt-${id}`): native selects that stay on the same page keep their `option` elements in the DOM with role "option".

## Unfinished at this head

- Sites/tasks/warehouse and dashboard/people/library stay on `Select` for their data-driven lists and land as rollout PRs D and E.
- Everything listed as unfinished in the base branches carries over, including the raw `<select` elements outside the screens above.

# Slice 5 (rollout PR D): sites, tasks and warehouse

As-built record of rollout PR D (branch `feat/select-chooser-rollout-d`), stacked on rollout PR C. Data-driven selects on these screens move to `ChooserSelect`; fixed short lists keep the plain `Select`, unchanged.

- `components/P4cPanels.tsx`: all seven pickers (dismantle order, dismantle RN, warehouse order, advance, supplier, issue/risk, record link) become `ChooserSelect`, each named by its external label with the missing-current-value fallback option kept. The Chooser input now omits its `aria-label` when the label prop is empty, so an external `<label htmlFor>` names the input.
- `pages/WarehouseLogistics.tsx`: the reorder-lines add-action picker and the RMA item picker become `ChooserSelect`.
- `pages/StatusUpdates.tsx`: the region pickers (status region and filter region) become `ChooserSelect`.
- `components/SiteSnags.tsx`: the snag shot picker, raise type and raise severity become `ChooserSelect`; the scope picker (CW/TE) keeps `Select` (fixed list).
- `components/AssignDialog.tsx`: the role picker (keeps its `—` none option) and the profile picker become `ChooserSelect`; level and team keep `Select` (fixed lists).
- `components/SiteDocuments.tsx`: the stage filter becomes `ChooserSelect`; the kind and status filters keep `Select` (fixed lists).
- `components/SiteAdminEdit.tsx`: the region picker becomes `ChooserSelect`; the scenario and custom-bool pickers keep `Select` (fixed lists).
- `components/SiteGateField.tsx`, `components/SiteTaskField.tsx`: the gate and task pickers become `ChooserSelect`, keeping their none option and the missing-current-value fallback option.
- `components/SiteIdentity.tsx`: the admin region picker becomes `ChooserSelect`.
- `pages/Sites.tsx`: the calendar date-field picker becomes `ChooserSelect`; the board swimlane keeps `Select` (fixed list).
- `pages/NewSite.tsx`: the region picker becomes `ChooserSelect` through a `data` flag on the shared field helper; the other new-site pickers (scenarios, flags, status, workflow locks) keep `Select` (fixed lists).
- `components/AssignmentPanels.tsx`: the vehicle picker becomes `ChooserSelect`, keeping its dates-dependent placeholder and missing-current-value fallback option; the member role keeps `Select` (fixed list).
- `components/TaskGrid.tsx`: the ball-holder filter becomes `ChooserSelect`; the timing sort keeps `Select` (fixed list).
- `components/SitesBulkEdit.tsx`: the field picker and the value picker become `ChooserSelect`; the value picker's boolean mode keeps its fixed yes/no choices as chooser options.
- Checked and left unchanged (fixed short lists only): `pages/Warehouse.tsx` (all seven selects), `components/BatchReview.tsx` (fixed sort keys), `components/TasksBoard.tsx` (fixed board columns).
- Tests updated to the Chooser interaction: `pages/p4c.test.tsx`, `pages/phase4b.test.tsx`, `pages/warehouseLogistics.test.tsx`, `pages/docsRegistersSnags.test.tsx`, `pages/p6DocsSnags.test.tsx` (the Arabic severity check opens the chooser first), `pages/phase3a.test.tsx`, `pages/masterCreateSites.test.tsx`, `pages/siteIdentity.test.tsx`, `pages/workflowLocks.test.tsx`, `pages/sitesCalendar.test.tsx`, `components/taskTiming.test.tsx`, `pages/kanbanBoards.test.tsx`, `components/assignment.test.tsx`, `pages/documents.test.tsx`, `pages/siteAdminEdit.test.tsx`, `pages/siteBulkEdit.test.tsx`.

## Unfinished at this head

- Dashboard, people and library screens stay on `Select` for their data-driven lists and land as rollout PR E.
- Everything listed as unfinished in the base branches carries over, including the raw `<select` elements outside the screens above.

# Slice 6 (rollout PR E): dashboard, people and library

As-built record of rollout PR E (branch `feat/select-chooser-rollout-e`), stacked on rollout PR D. Data-driven selects on these screens move to `ChooserSelect`; fixed short lists keep the plain `Select`, unchanged.

- `pages/Dashboard.tsx`: the phase, stream and view filters become `ChooserSelect`; the export format keeps `Select` (fixed list).
- `pages/dashboardQuickFilters.tsx`: the quick site filters become `ChooserSelect`.
- `components/AccessGuide.tsx`: the person, module and region pickers become `ChooserSelect`.
- `components/InviteDialog.tsx`: the per-row role and profile pickers and the department picker become `ChooserSelect`; level and team keep `Select` (fixed lists).
- `pages/Users.tsx`: the role filter becomes `ChooserSelect`; the status filter keeps `Select` (fixed list).
- `pages/Roles.tsx`: the default profile becomes `ChooserSelect`. `pages/Profiles.tsx`: the start-from profile becomes `ChooserSelect`.
- `components/OrgDialog.tsx`: the department picker becomes `ChooserSelect`.
- `pages/Templates.tsx`: the batch register filter becomes `ChooserSelect`; the status and stream filters keep `Select` (fixed lists).
- `pages/CompaniesOnboarding.tsx`: the bulk item picker becomes `ChooserSelect`; the bulk status keeps `Select` (fixed list).
- `pages/Workload.tsx`: the region filter becomes `ChooserSelect`. `pages/Assignments.tsx`: the role filter becomes `ChooserSelect`.
- `pages/DailyPlan.tsx`: the add-site and create-plan region pickers become `ChooserSelect`, and the three raw `<select` field editors on the same screen (plan type, company, create region) become `ChooserSelect` too, clearing the pre-existing no-restricted-syntax lint errors on this file; the plan type and company pickers keep their missing-current-value fallback options.
- `pages/Messages.tsx`: the new-message contacts picker becomes `ChooserSelect` (per-option test ids move from `new-message-opt-<employee_id>` to the standard `new-message-to-opt-<id>`).
- `pages/MyLabels.tsx`: the label filter becomes `ChooserSelect`.
- `components/EntityLocks.tsx`: the column picker becomes `ChooserSelect`.
- `components/DocSlots.tsx`: the suggestion slot pickers become `ChooserSelect`.
- `components/RecordTemplateBar.tsx`: the start-from picker becomes `ChooserSelect`, with the templates and recent records drawn as chooser groups.
- `components/PhotoField.tsx`: the site picker becomes `ChooserSelect`.
- `pages/library/Media.tsx`: the document type and snag type facet filters become `ChooserSelect` through a `data` flag on the shared filter helper; the source, geo, kind and status filters keep `Select` (fixed lists).
- `components/logs/LogFilters.tsx`: the region filter becomes `ChooserSelect`; the via and entity-type filters keep `Select` (fixed lists).
- `pages/Matrix.tsx`: the overrides region picker becomes `ChooserSelect`. `pages/Delegation.tsx`: the role/group target picker becomes `ChooserSelect`. `pages/Field.tsx`: the snag-site picker becomes `ChooserSelect`.
- Checked and left unchanged (fixed short lists only): `pages/Profile.tsx` (all six selects), `pages/SecurityLog.tsx` (the outcome filter is a fixed list; the event picker is a native multi-select, the same scoped exception as rollout C), `components/NavLayoutEditor.tsx` (fixed icon list), `pages/Inbox.tsx` (fixed show modes), `pages/AnnouncementResults.tsx` (fixed decisions), `pages/Absence.tsx` (fixed kinds and cover actions), `components/DashboardShare.tsx` (fixed day counts).
- Tests updated to the Chooser interaction: `pages/phase3b.test.tsx`, `pages/phase2.test.tsx`, `pages/accessGuide.test.tsx`, `pages/dashboard.test.tsx`, `pages/dashboardOwnerAnswers.test.tsx`, `pages/dashboardPhaseFilter.test.tsx`, `pages/dashboardCompare.test.tsx`, `pages/messagesAnnouncements.test.tsx`, `pages/labels.test.tsx`, `pages/entityLocks.test.tsx`, `pages/dailyPlanLocks.test.tsx`, `pages/peopleRealShapes.test.tsx`, `pages/invitations.test.tsx`, `pages/CompaniesOnboarding.test.tsx`, `pages/phase4b.test.tsx`, `pages/roleDialogTabs.test.tsx`.

## Unfinished at this head

- The scoped exceptions from slices 4 to 6 (multi-value pickers, InlineCell/WideTable inline editors) stay on the native `Select`.
- Everything listed as unfinished in the base branches carries over, including the raw `<select` elements outside the screens above.
