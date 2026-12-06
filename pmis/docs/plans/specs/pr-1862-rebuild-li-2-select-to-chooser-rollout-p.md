# Rebuild: LI-2 Select-to-Chooser rollout part 1

Spec note for PR #1862, extracted from the diff against its base branch (`feat/e3-chooser-base-r`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Rebuild: LI-2 Select-to-Chooser rollout part 1
- Base branch: `feat/e3-chooser-base-r`
- Size: 34 files changed, 140 insertions(+), 68 deletions(-)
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
- accrev.module
- accrev.pick_module
- dq.pick_region
- dq.all_regions
- fbudget.add_party
- registers.choose
- links.from
- links.choose
- links.field
- links.to
- holder.role
- holder.group

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- ChooserSelect (`apps/web/src/components/ui/chooserSelect.test.tsx`)
- filters by typing and reports the picked id (`apps/web/src/components/ui/chooserSelect.test.tsx`)
- offers the none choice when allowed (`apps/web/src/components/ui/chooserSelect.test.tsx`)

## Files
Code:
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/components/Comments.tsx`
- `apps/web/src/components/CustomFactorsSettings.tsx`
- `apps/web/src/components/DashViewMenu.tsx`
- `apps/web/src/components/FieldTripSection.tsx`
- `apps/web/src/components/PlanBaselines.tsx`
- `apps/web/src/components/ui/ChooserSelect.tsx`
- `apps/web/src/components/ui/index.ts`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/settings/AccessExplanation.tsx`
- `apps/web/src/pages/settings/AccessReview.tsx`
- `apps/web/src/pages/settings/CompanyScoreSettings.tsx`
- `apps/web/src/pages/settings/CurveSource.tsx`
- `apps/web/src/pages/settings/CustomWidgets.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/DataQuality.tsx`
- `apps/web/src/pages/settings/FinanceBudgets.tsx`
- `apps/web/src/pages/settings/Imports.tsx`
- `apps/web/src/pages/settings/LinkFills.tsx`
- `apps/web/src/pages/settings/LinkTriggers.tsx`
- `apps/web/src/pages/settings/MatrixCoverage.tsx`
- `apps/web/src/pages/settings/PartyTypeMap.tsx`
- `apps/web/src/pages/settings/RecycleBin.tsx`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
- `apps/web/src/pages/settings/StaffVisibility.tsx`
- `apps/web/src/pages/settings/WarrantyDefaultMonths.tsx`
Tests:
- `apps/web/src/components/ui/chooserSelect.test.tsx`
- `apps/web/src/pages/matrixCoverage.test.tsx`
- `apps/web/src/pages/recycleBin.test.tsx`
- `apps/web/src/pages/settings/AccessTransparency.test.tsx`
- `apps/web/src/pages/settings/FinanceBudgets.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-select-chooser-rollout-2.md`
- `docs/changelog-fragments/2026-12-03-select-chooser-settings-1.md`
- `docs/spec/chooser-select-settings-rollout.md`
