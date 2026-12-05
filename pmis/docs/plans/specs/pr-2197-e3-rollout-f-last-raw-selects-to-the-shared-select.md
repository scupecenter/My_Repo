# E3 rollout F: last raw selects to the shared Select (DAY1-27)

Spec note for PR #2197, written from the diff of its own commits (not already on main or on its base branch `feat/select-chooser-rollout-e`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: E3 rollout F: last raw selects to the shared Select (DAY1-27)
- Head branch: `feat/select-chooser-rollout-f`; base branch: `feat/select-chooser-rollout-e`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Own commits: 3
  - 3c52f2da92 E3 rollout F: last four raw selects to the shared Select (DAY1-27, decRC-1 complete)
  - 8ae93e6af8 E3 rollout F: the 28 remaining raw selects in 17 files move to the shared Select (DAY1-27)
  - c50849157f fix(web): ChooserSelect imports; widen option, filter and test helper types for the rollout

## Files
API:
- none

Web:
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/components/Comments.tsx`
- `apps/web/src/components/CustomFactorsSettings.tsx`
- `apps/web/src/components/DashViewMenu.tsx`
- `apps/web/src/components/FieldTripSection.tsx`
- `apps/web/src/components/PlanBaselines.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/StatusUpdates.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/settings/AccessExplanation.tsx`
- `apps/web/src/pages/settings/AccessReview.tsx`
- `apps/web/src/pages/settings/CompanyScoreSettings.tsx`
- `apps/web/src/pages/settings/CurveSource.tsx`
- `apps/web/src/pages/settings/CustomWidgets.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/FinanceBudgets.tsx`
- `apps/web/src/pages/settings/GoalsSettings.tsx`
- `apps/web/src/pages/settings/Imports.tsx`
- `apps/web/src/pages/settings/IssueTaskMap.tsx`
- `apps/web/src/pages/settings/LinkFills.tsx`
- `apps/web/src/pages/settings/LinkTriggers.tsx`
- `apps/web/src/pages/settings/MeasureRuleEditor.tsx`
- `apps/web/src/pages/settings/PartyTypeMap.tsx`
- and 1 more

Database:
- none

Tests:
- `apps/web/src/pages/savedViews.test.tsx`

Docs:
- `HANDOVER.md`
- `docs/changelog-fragments/2026-12-03-select-chooser-rollout-f.md`

Other:
- none

## Not done
- Anything not listed in the files above. No behaviour beyond the diff is specified here.
- Open questions the PR does not settle are for the owner to add under this heading.
