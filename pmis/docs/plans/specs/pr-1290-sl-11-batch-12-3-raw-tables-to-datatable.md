# SL-11 batch 12: 3 raw tables to DataTable (63 to 60)

Spec note for PR #1290, extracted from the diff against its base branch (`feat/sl11-tables-11`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: SL-11 batch 12: 3 raw tables to DataTable (63 to 60)
- Base branch: `feat/sl11-tables-11`
- Size: 41 files changed, 905 insertions(+), 681 deletions(-)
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
- dr.col_table
- dr.col_rows
- common.edit
- common.remove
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
- links.from
- links.field
- links.to
- links.state
- links.enabled
- links.enforce
- links.same_site
- sla_admin.select
- sla_admin.col_task
- sla_admin.col_min
- sla_admin.col_max
- sla_admin.col_unit
- wfe.sla_section.unit_working
- wfe.sla_section.unit_calendar
- sla_admin.col_start
- and 8 more

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- DataTable (E14) (`apps/web/src/components/dataTable.test.tsx`)
- renders the header, one row per item, and the classes and attributes it is given (`apps/web/src/components/dataTable.test.tsx`)
- E14: raw tables in screens (the number only goes down) (`apps/web/src/lib/tableMetric.test.ts`)
- has no more hand-written <table> than the baseline, and the table components are the allowed place (`apps/web/src/lib/tableMetric.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/BatchEditBar.tsx`
- `apps/web/src/components/CompanyScoreCard.tsx`
- `apps/web/src/components/DashboardShare.tsx`
- `apps/web/src/components/DataTable.tsx`
- `apps/web/src/components/EffectiveAccessCard.tsx`
- `apps/web/src/components/InsightPanels.tsx`
- `apps/web/src/components/InvitationsTab.tsx`
- `apps/web/src/components/WorkflowLocks.tsx`
- `apps/web/src/pages/Assignments.tsx`
- `apps/web/src/pages/CompanyScoreRanking.tsx`
- `apps/web/src/pages/Delegation.tsx`
- `apps/web/src/pages/OnlineNow.tsx`
- `apps/web/src/pages/Roles.tsx`
- `apps/web/src/pages/SecurityLog.tsx`
- `apps/web/src/pages/UserDetail.tsx`
- `apps/web/src/pages/Users.tsx`
- `apps/web/src/pages/dashboardCompare.tsx`
- `apps/web/src/pages/dashboardPhase.tsx`
- `apps/web/src/pages/dashboardScorecard.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/pages/settings/DataReset.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/Lists.tsx`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
- `apps/web/src/pages/settings/SlaRuleAdmin.tsx`
- `apps/web/src/pages/settings/TeamScopeMatch.tsx`
Tests:
- `apps/web/src/components/dataTable.test.tsx`
- `apps/web/src/lib/tableMetric.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-e14-datatable-b1.md`
- `docs/changelog-fragments/2026-12-03-sl11-b10.md`
- `docs/changelog-fragments/2026-12-03-sl11-b11.md`
- `docs/changelog-fragments/2026-12-03-sl11-b12.md`
- `docs/changelog-fragments/2026-12-03-sl11-b3.md`
- `docs/changelog-fragments/2026-12-03-sl11-b5.md`
- `docs/changelog-fragments/2026-12-03-sl11-b6.md`
- `docs/changelog-fragments/2026-12-03-sl11-b7.md`
- `docs/changelog-fragments/2026-12-03-sl11-b8.md`
- `docs/changelog-fragments/2026-12-03-sl11-b9.md`
