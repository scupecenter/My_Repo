# feat(web): DS-12 rollout batch 1, Field on 13 Settings rows, SettingsEmpty on 7 lists, stacked on #1730

Spec note for PR #1749, extracted from the diff against its base branch (`feat/ds12-field-empty`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): DS-12 rollout batch 1, Field on 13 Settings rows, SettingsEmpty on 7 lists, stacked on #1730
- Base branch: `feat/ds12-field-empty`
- Size: 16 files changed, 79 insertions(+), 58 deletions(-)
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
- custreg.empty
- custreg.name_en
- custreg.name_ar
- ft.none
- outbound.kind
- outbound.label
- struct.no_proposals
- health.jobs_empty
- wfe.migrate_none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- DS-12 Field on Settings screens (`apps/web/src/pages/settings/ds12Rollout1.test.tsx`)
- Forecast method: the label of the method row is linked to its select (`apps/web/src/pages/settings/ds12Rollout1.test.tsx`)
- Custom registers: the empty state is shown with its test id (`apps/web/src/pages/settings/ds12Rollout1.test.tsx`)

## Files
Code:
- `apps/web/src/pages/settings/CustomRegisters.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/ForecastMethod.tsx`
- `apps/web/src/pages/settings/FormTemplates.tsx`
- `apps/web/src/pages/settings/HealthBands.tsx`
- `apps/web/src/pages/settings/MatrixCoverage.tsx`
- `apps/web/src/pages/settings/OutboundSettings.tsx`
- `apps/web/src/pages/settings/RecycleBin.tsx`
- `apps/web/src/pages/settings/SlaTasksPanel.tsx`
- `apps/web/src/pages/settings/SnapshotSchedule.tsx`
- `apps/web/src/pages/settings/StructureByTemplate.tsx`
- `apps/web/src/pages/settings/SystemHealth.tsx`
- `apps/web/src/pages/settings/WorkflowStructure.tsx`
Tests:
- `apps/web/src/pages/settings/ds12Rollout1.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-ds12-rollout-1.md`
- `docs/spec/ds12-field-empty-state.md`
