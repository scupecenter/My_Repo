# DS-12: one Field component and Empty state in Settings

Spec note for PR #1016, extracted from the diff against its base branch (`feat/ds4-stage2b`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DS-12: one Field component and Empty state in Settings
- Base branch: `feat/ds4-stage2b`
- Size: 43 files changed, 260 insertions(+), 338 deletions(-)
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
- rules.floor
- as.no_cards
- cal.name_en
- cal.name_ar
- cal.kind
- cal.kind_national
- cal.kind_religious
- custreg.name_en
- custreg.name_ar
- dq.none_on
- dr.reason_label
- dr.type_phrase
- dr.expiry_label
- dr.hours_label
- dr.cooloff_label
- dr.no_backup_type
- dr.narrow_no_batches
- dr.narrow_from
- dr.narrow_to
- docs.lib.name_ar
- docs.f_kind
- common.all
- docs.lib.placement_filter
- ft.reset
- ft.file
- lists.value_type
- lists.parent_list
- lists.status
- lists.parent_value
- seq.col_reset
- and 18 more

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- Field (`apps/web/src/components/ui/field.test.tsx`)
- ties label, hint and error to the control (`apps/web/src/components/ui/field.test.tsx`)
- keeps an id the control already has and omits empty notes (`apps/web/src/components/ui/field.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/ui/Field.tsx`
- `apps/web/src/components/ui/index.ts`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/AlertSettings.tsx`
- `apps/web/src/pages/settings/ArchiveSettings.tsx`
- `apps/web/src/pages/settings/Calendar.tsx`
- `apps/web/src/pages/settings/CompanyDocumentTypes.tsx`
- `apps/web/src/pages/settings/CompanyOnboardingItems.tsx`
- `apps/web/src/pages/settings/ContractorPerfThresholds.tsx`
- `apps/web/src/pages/settings/CustomRegisters.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/DataQuality.tsx`
- `apps/web/src/pages/settings/DataReset.tsx`
- `apps/web/src/pages/settings/DeriveRules.tsx`
- `apps/web/src/pages/settings/DocumentLibrary.tsx`
- `apps/web/src/pages/settings/ForecastMethod.tsx`
- `apps/web/src/pages/settings/ForecastWindow.tsx`
- `apps/web/src/pages/settings/FormTemplates.tsx`
- `apps/web/src/pages/settings/GecolOrderWarnings.tsx`
- `apps/web/src/pages/settings/HealthBands.tsx`
- `apps/web/src/pages/settings/IssueTaskMap.tsx`
- `apps/web/src/pages/settings/Lists.tsx`
- `apps/web/src/pages/settings/LoginScreenSettings.tsx`
- `apps/web/src/pages/settings/MailPolicy.tsx`
- `apps/web/src/pages/settings/NumberSequences.tsx`
- `apps/web/src/pages/settings/OutboundSettings.tsx`
- `apps/web/src/pages/settings/ProgressRag.tsx`
- `apps/web/src/pages/settings/SiteMerge.tsx`
- `apps/web/src/pages/settings/SlaRuleAdmin.tsx`
- `apps/web/src/pages/settings/SlaTasksPanel.tsx`
- `apps/web/src/pages/settings/SnapshotSchedule.tsx`
- `apps/web/src/pages/settings/TaskSourceRules.tsx`
- `apps/web/src/pages/settings/TeamScopeMatch.tsx`
- `apps/web/src/pages/settings/WeightSets.tsx`
- `apps/web/src/pages/settings/WorkflowStructure.tsx`
- `apps/web/src/pages/settings/studio/OldVersions.tsx`
- `apps/web/src/pages/settings/studio/StudioReview.tsx`
- `apps/web/src/pages/settings/wf/Conditions.tsx`
- `apps/web/src/pages/settings/wf/Forms.tsx`
Tests:
- `apps/web/src/components/ui/field.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-ds12-field-labels.md`
