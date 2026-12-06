# DS-12 slice 1: Field component across Settings raw label blocks

Spec note for PR #1850, extracted from the diff against its base branch (`feat/ds9-12-li5-ds11`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DS-12 slice 1: Field component across Settings raw label blocks
- Base branch: `feat/ds9-12-li5-ds11`
- Size: 51 files changed, 261 insertions(+), 389 deletions(-)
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
- rules.networks
- rules.networks_hint
- as.zip_limit
- cal.date
- cal.announced_date
- cal.announced_hint
- cal.inline_reason
- dq.max_rows
- dq.pick_check
- dq.all_checks
- dq.pick_region
- dq.all_regions
- docs.lib.code
- docs.lib.kind
- docs.lib.form_kind
- docs.lib.name_en
- docs.lib.rule
- docs.lib.rule_help
- site.custom.near_airport
- docs.lib.formats
- docs.lib.max_size
- docs.lib.min_files
- docs.lib.max_files
- docs.lib.unlimited
- docs.lib.photo_min
- docs.lib.effective
- marks.reason
- fps.distance_unit
- fhs.settle_warn_days
- ft.pattern
- and 103 more

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- keeps the control\ (`apps/web/src/components/ui/field.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/ui/Field.tsx`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/AlertSettings.tsx`
- `apps/web/src/pages/settings/ArchiveSettings.tsx`
- `apps/web/src/pages/settings/Calendar.tsx`
- `apps/web/src/pages/settings/ContractorPerfThresholds.tsx`
- `apps/web/src/pages/settings/ContractorRules.tsx`
- `apps/web/src/pages/settings/DailyPlanSettings.tsx`
- `apps/web/src/pages/settings/DataQuality.tsx`
- `apps/web/src/pages/settings/DocumentLibrary.tsx`
- `apps/web/src/pages/settings/DocumentMarksSettings.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.tsx`
- `apps/web/src/pages/settings/FinanceHubSettings.tsx`
- `apps/web/src/pages/settings/FormTemplates.tsx`
- `apps/web/src/pages/settings/HistoricalWaiver.tsx`
- `apps/web/src/pages/settings/Identity.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `apps/web/src/pages/settings/ItemColumns.tsx`
- `apps/web/src/pages/settings/MapSettings.tsx`
- `apps/web/src/pages/settings/MatrixCoverage.tsx`
- `apps/web/src/pages/settings/MatrixSimulate.tsx`
- `apps/web/src/pages/settings/MeasureRuleEditor.tsx`
- `apps/web/src/pages/settings/MediaGeoSettings.tsx`
- `apps/web/src/pages/settings/MediaSettings.tsx`
- `apps/web/src/pages/settings/NewDeviceCode.tsx`
- `apps/web/src/pages/settings/Notifications.tsx`
- `apps/web/src/pages/settings/NumberSequences.tsx`
- `apps/web/src/pages/settings/OutboundSettings.tsx`
- `apps/web/src/pages/settings/PmSchedulesSettings.tsx`
- `apps/web/src/pages/settings/RecycleBin.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/Retention.tsx`
- `apps/web/src/pages/settings/Rules.tsx`
- `apps/web/src/pages/settings/SlaRuleAdmin.tsx`
- `apps/web/src/pages/settings/SlaRules.tsx`
- `apps/web/src/pages/settings/SlaTasksPanel.tsx`
- `apps/web/src/pages/settings/StaffVisibility.tsx`
- `apps/web/src/pages/settings/SupportAccess.tsx`
- `apps/web/src/pages/settings/WeightSets.tsx`
- `apps/web/src/pages/settings/studio/Studio.tsx`
- `apps/web/src/pages/settings/studio/StudioAdd.tsx`
- `apps/web/src/pages/settings/studio/StudioAddColumn.tsx`
- `apps/web/src/pages/settings/studio/StudioColumns.tsx`
- `apps/web/src/pages/settings/studio/StudioForms.tsx`
- `apps/web/src/pages/settings/studio/StudioLists.tsx`
- `apps/web/src/pages/settings/wf/Conditions.tsx`
- `apps/web/src/pages/settings/wf/SlaWeightSection.tsx`
Tests:
- `apps/web/src/components/ui/field.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-ds12-field-slice1.md`
