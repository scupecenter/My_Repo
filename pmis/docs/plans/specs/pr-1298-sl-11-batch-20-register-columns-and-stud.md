# SL-11 batch 20: register columns and Studio columns tables to DataTable (28 to 26)

Spec note for PR #1298, extracted from the diff against its base branch (`feat/sl11-tables-19`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: SL-11 batch 20: register columns and Studio columns tables to DataTable (28 to 26)
- Base branch: `feat/sl11-tables-19`
- Size: 62 files changed, 1469 insertions(+), 1523 deletions(-)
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
- cal.empty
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
- common.edit
- common.remove
- dr.col_table
- dr.col_rows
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
- lists.new
- lists.no_values
- lists.default
- lists.label_en
- lists.label_ar
- and 44 more

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- DataTable (E14) (`apps/web/src/components/dataTable.test.tsx`)
- renders the header, one row per item, and the classes and attributes it is given (`apps/web/src/components/dataTable.test.tsx`)
- DataTable (SL-11 batch 15 props) (`apps/web/src/components/dataTable.test.tsx`)
- draws a group heading above an item only when before returns one (`apps/web/src/components/dataTable.test.tsx`)
- takes rowClass as a function of the row (`apps/web/src/components/dataTable.test.tsx`)
- makes rows focusable and lets Enter act like a click only with rowActivate (`apps/web/src/components/dataTable.test.tsx`)
- E14: raw tables in screens (the number only goes down) (`apps/web/src/lib/tableMetric.test.ts`)
- has no more hand-written <table> than the baseline, and the table components are the allowed place (`apps/web/src/lib/tableMetric.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/BatchEditBar.tsx`
- `apps/web/src/components/CompanyScoreCard.tsx`
- `apps/web/src/components/DashboardShare.tsx`
- `apps/web/src/components/DataTable.tsx`
- `apps/web/src/components/DocumentsGrid.tsx`
- `apps/web/src/components/EffectiveAccessCard.tsx`
- `apps/web/src/components/InsightPanels.tsx`
- `apps/web/src/components/InvitationsTab.tsx`
- `apps/web/src/components/RegisterFieldTypes.tsx`
- `apps/web/src/components/RegisterRiskMatrix.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/WorkflowLocks.tsx`
- `apps/web/src/pages/Assignments.tsx`
- `apps/web/src/pages/CompanyScoreRanking.tsx`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/Delegation.tsx`
- `apps/web/src/pages/NewSite.tsx`
- `apps/web/src/pages/OnlineNow.tsx`
- `apps/web/src/pages/Profiles.tsx`
- `apps/web/src/pages/Roles.tsx`
- `apps/web/src/pages/SecurityLog.tsx`
- `apps/web/src/pages/UserDetail.tsx`
- `apps/web/src/pages/Users.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/dashboardCompare.tsx`
- `apps/web/src/pages/dashboardOps.tsx`
- `apps/web/src/pages/dashboardPhase.tsx`
- `apps/web/src/pages/dashboardPsTable.tsx`
- `apps/web/src/pages/dashboardScorecard.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/pages/settings/Calendar.tsx`
- `apps/web/src/pages/settings/DataReset.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/Lists.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
- `apps/web/src/pages/settings/SlaRuleAdmin.tsx`
- `apps/web/src/pages/settings/SlaRules.tsx`
- `apps/web/src/pages/settings/TeamScopeMatch.tsx`
Tests:
- `apps/web/src/components/dataTable.test.tsx`
- `apps/web/src/lib/tableMetric.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-e14-datatable-b1.md`
- `docs/changelog-fragments/2026-12-03-sl11-b10.md`
- `docs/changelog-fragments/2026-12-03-sl11-b11.md`
- `docs/changelog-fragments/2026-12-03-sl11-b12.md`
- `docs/changelog-fragments/2026-12-03-sl11-b13.md`
- `docs/changelog-fragments/2026-12-03-sl11-b14.md`
- `docs/changelog-fragments/2026-12-03-sl11-b15.md`
- `docs/changelog-fragments/2026-12-03-sl11-b16.md`
- `docs/changelog-fragments/2026-12-03-sl11-b17.md`
- `docs/changelog-fragments/2026-12-03-sl11-b18.md`
- `docs/changelog-fragments/2026-12-03-sl11-b19.md`
- `docs/changelog-fragments/2026-12-03-sl11-b20.md`
- `docs/changelog-fragments/2026-12-03-sl11-b3.md`
- `docs/changelog-fragments/2026-12-03-sl11-b5.md`
- `docs/changelog-fragments/2026-12-03-sl11-b6.md`
- `docs/changelog-fragments/2026-12-03-sl11-b7.md`
- `docs/changelog-fragments/2026-12-03-sl11-b8.md`
- `docs/changelog-fragments/2026-12-03-sl11-b9.md`
