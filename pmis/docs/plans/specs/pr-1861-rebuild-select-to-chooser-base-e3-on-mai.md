# Rebuild: Select-to-Chooser base (e3) on main

Spec note for PR #1861, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Rebuild: Select-to-Chooser base (e3) on main
- Base branch: `main`
- Size: 198 files changed, 1425 insertions(+), 994 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- cal.kind_national
- cal.kind_religious
- cal.year
- capset.region
- capset.skill
- custreg.site_scoped
- custreg.multiple
- dhs.badge
- dq.enabled
- dq.all_checks
- dq.all_regions
- dr.cooloff_unit
- tstd.display_wrap
- tstd.display_zebra
- tstd.display_groupbar
- tstd.display_rangeedit
- docs.lib.target
- docs.lib.mandatory
- docs.lib.active
- docs.lib.expiry
- docs.lib.camera_only
- docs.lib.blocks_send
- docs.f_kind
- common.all
- docs.lib.show_inactive
- marks.signature
- marks.stamp
- radar.recipients_hint
- fps.enabled
- fps.show_distance
- and 79 more

## Strings added (key names)
- en (4): recent, create_new, fewer, saved
- ar (4): recent, create_new, fewer, saved

## Tests added
- Select (`apps/web/src/components/Select.test.tsx`)
- draws one select element and passes props through (`apps/web/src/components/Select.test.tsx`)
- Chooser (`apps/web/src/components/ui/chooser.test.tsx`)
- filters as you type, groups, and picks with the keyboard (`apps/web/src/components/ui/chooser.test.tsx`)
- shows chips with +N past the limit and expands (`apps/web/src/components/ui/chooser.test.tsx`)
- does not pick a disabled option, remembers recents, offers create (`apps/web/src/components/ui/chooser.test.tsx`)
- DS-4 stage 2 primitives (`apps/web/src/components/ui/stage2.test.tsx`)
- Switch is a checkbox with role switch: same value, same events, test id kept (`apps/web/src/components/ui/stage2.test.tsx`)
- Switch shows the Saved confirmation only when saved (`apps/web/src/components/ui/stage2.test.tsx`)
- Input and Badge wrap the existing classes (`apps/web/src/components/ui/stage2.test.tsx`)
- Switch in a table cell (`apps/web/src/components/ui/stage2.test.tsx`)
- takes its name from aria-label when there is no visible label (`apps/web/src/components/ui/stage2.test.tsx`)
- DS-4 stage 1 primitives (`apps/web/src/components/ui/ui.test.tsx`)
- Button wraps the existing classes and defaults to type button (`apps/web/src/components/ui/ui.test.tsx`)
- StatusChip uses the status tokens (`apps/web/src/components/ui/ui.test.tsx`)
- Toolbar is a labelled toolbar with the end slot, and warns on two primaries (`apps/web/src/components/ui/ui.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/eslint.config.js`
- `apps/web/src/components/AccessGuide.tsx`
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/components/AdminTaskOverride.tsx`
- `apps/web/src/components/AssignDialog.tsx`
- `apps/web/src/components/AssignTemplates.tsx`
- `apps/web/src/components/AssignmentPanels.tsx`
- `apps/web/src/components/BatchReview.tsx`
- `apps/web/src/components/BulkSetFieldDialog.tsx`
- `apps/web/src/components/ColumnDialog.tsx`
- `apps/web/src/components/Combobox.tsx`
- `apps/web/src/components/Comments.tsx`
- `apps/web/src/components/CompanyContactsDocuments.tsx`
- `apps/web/src/components/CompanyOnboarding.tsx`
- `apps/web/src/components/CustomFactorsSettings.tsx`
- `apps/web/src/components/DashViewMenu.tsx`
- `apps/web/src/components/DashboardShare.tsx`
- `apps/web/src/components/DelayPeriods.tsx`
- `apps/web/src/components/DocSlots.tsx`
- `apps/web/src/components/DocumentsGrid.tsx`
- `apps/web/src/components/EntityLocks.tsx`
- `apps/web/src/components/FieldTripSection.tsx`
- `apps/web/src/components/FilterBuilder.tsx`
- `apps/web/src/components/FindReplaceDialog.tsx`
- `apps/web/src/components/FormatRulesEditor.tsx`
- `apps/web/src/components/InlineCell.tsx`
- `apps/web/src/components/InvitationsTab.tsx`
- `apps/web/src/components/InviteDialog.tsx`
- `apps/web/src/components/LabelPicker.tsx`
- `apps/web/src/components/NavLayoutEditor.tsx`
- `apps/web/src/components/NotificationEscalationCard.tsx`
- `apps/web/src/components/NotificationPrefsSection.tsx`
- `apps/web/src/components/OrgDialog.tsx`
- `apps/web/src/components/P4cPanels.tsx`
- `apps/web/src/components/PeoplePicker.tsx`
- `apps/web/src/components/PhotoField.tsx`
- `apps/web/src/components/PlanBaselines.tsx`
- `apps/web/src/components/RecordTemplateBar.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RegisterFieldTypes.tsx`
- `apps/web/src/components/RegisterFields.tsx`
- `apps/web/src/components/SavedViews.tsx`
- `apps/web/src/components/Select.tsx`
- `apps/web/src/components/SiteAdminEdit.tsx`
- `apps/web/src/components/SiteDocuments.tsx`
- `apps/web/src/components/SiteGantt.tsx`
- `apps/web/src/components/SiteGateField.tsx`
- `apps/web/src/components/SiteIdentity.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/components/SiteTaskField.tsx`
- `apps/web/src/components/SitesBulkEdit.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/components/TaskRegisterFields.tsx`
- `apps/web/src/components/TasksBoard.tsx`
- `apps/web/src/components/UnifiedFilter.tsx`
- `apps/web/src/components/WideTable.tsx`
- `apps/web/src/components/logs/LogFilters.tsx`
- `apps/web/src/components/ui/Badge.tsx`
- `apps/web/src/components/ui/Button.tsx`
- and 132 more
Tests:
- `apps/web/src/components/Select.test.tsx`
- `apps/web/src/components/ui/chooser.test.tsx`
- `apps/web/src/components/ui/stage2.test.tsx`
- `apps/web/src/components/ui/ui.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-e3-chooser-base.md`
- `docs/spec/ds4-e3-one-choice-controls.md`
