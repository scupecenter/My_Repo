# Select-to-Chooser part 8: register options, derive rules, alert rules

Spec note for PR #1179, extracted from the diff against its base branch (`feat/select-chooser-part7`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Select-to-Chooser part 8: register options, derive rules, alert rules
- Base branch: `feat/select-chooser-part7`
- Size: 210 files changed, 5525 insertions(+), 4197 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web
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
- registers.choose
- cal.kind_national
- cal.kind_religious
- cal.year
- custreg.site_scoped
- custreg.multiple
- dhs.badge
- dq.enabled
- dq.all_checks
- dq.pick_region
- dq.all_regions
- dr.cooloff_unit
- tstd.display_wrap
- tstd.display_zebra
- tstd.display_groupbar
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
- fps.enabled
- fps.show_distance
- goals.metric
- goals.region
- and 83 more

## Strings added (key names)
- en (1279): title, dismiss, register_traits, fill_down, fill_down_tip, range_done, nearest, nearest_busy, nearest_denied, nearest_none, nearest_note, site_away, subtitle, off, offline, stale, no_data, no_rights, pending, queue_title, queue_empty, queued, sync_now, synced, discard
- ar (1292): title, dismiss, register_traits, fill_down, fill_down_tip, range_done, nearest, nearest_busy, nearest_denied, nearest_none, nearest_note, site_away, subtitle, off, offline, stale, no_data, no_rights, pending, queue_title, queue_empty, queued, sync_now, synced, discard

## Tests added
- Select (`apps/web/src/components/Select.test.tsx`)
- draws one select element and passes props through (`apps/web/src/components/Select.test.tsx`)
- Chooser (`apps/web/src/components/ui/chooser.test.tsx`)
- filters as you type, groups, and picks with the keyboard (`apps/web/src/components/ui/chooser.test.tsx`)
- shows chips with +N past the limit and expands (`apps/web/src/components/ui/chooser.test.tsx`)
- does not pick a disabled option, remembers recents, offers create (`apps/web/src/components/ui/chooser.test.tsx`)
- ChooserSelect (`apps/web/src/components/ui/chooserSelect.test.tsx`)
- filters by typing and reports the picked id (`apps/web/src/components/ui/chooserSelect.test.tsx`)
- offers the none choice when allowed (`apps/web/src/components/ui/chooserSelect.test.tsx`)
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
- workflow conditions use the Chooser for task and milestone references (part 6) (`apps/web/src/pages/settings/wf/conditionsChooser.test.tsx`)
- picks a task reference through the Chooser and keeps the test id and the stored value (`apps/web/src/pages/settings/wf/conditionsChooser.test.tsx`)
- offers the milestones of the version for a milestone condition (`apps/web/src/pages/settings/wf/conditionsChooser.test.tsx`)

## Files
Code:
- `CHANGELOG.md`
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/web/eslint.config.js`
- `apps/web/src/components/AccessGuide.tsx`
- `apps/web/src/components/AdminTaskOverride.tsx`
- `apps/web/src/components/AssignDialog.tsx`
- `apps/web/src/components/AssignmentPanels.tsx`
- `apps/web/src/components/BatchReview.tsx`
- `apps/web/src/components/BulkSetFieldDialog.tsx`
- `apps/web/src/components/ColumnDialog.tsx`
- `apps/web/src/components/Combobox.tsx`
- `apps/web/src/components/CompanyContactsDocuments.tsx`
- `apps/web/src/components/CompanyOnboarding.tsx`
- `apps/web/src/components/DashboardShare.tsx`
- `apps/web/src/components/DelayPeriods.tsx`
- `apps/web/src/components/DocSlots.tsx`
- `apps/web/src/components/DocumentsGrid.tsx`
- `apps/web/src/components/EntityLocks.tsx`
- `apps/web/src/components/FilterBuilder.tsx`
- `apps/web/src/components/FindReplaceDialog.tsx`
- `apps/web/src/components/FormatRulesEditor.tsx`
- `apps/web/src/components/InlineCell.tsx`
- `apps/web/src/components/InvitationsTab.tsx`
- `apps/web/src/components/InviteDialog.tsx`
- `apps/web/src/components/LabelPicker.tsx`
- `apps/web/src/components/NavLayoutEditor.tsx`
- `apps/web/src/components/OrgDialog.tsx`
- `apps/web/src/components/P4cPanels.tsx`
- `apps/web/src/components/PeoplePicker.tsx`
- `apps/web/src/components/PhotoField.tsx`
- `apps/web/src/components/RecordTemplateBar.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RegisterFieldTypes.tsx`
- `apps/web/src/components/RegisterFields.tsx`
- `apps/web/src/components/SavedViews.tsx`
- `apps/web/src/components/Select.tsx`
- `apps/web/src/components/SiteAdminEdit.tsx`
- `apps/web/src/components/SiteDocuments.tsx`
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
- `apps/web/src/components/ui/Chooser.tsx`
- `apps/web/src/components/ui/ChooserSelect.tsx`
- `apps/web/src/components/ui/Input.tsx`
- `apps/web/src/components/ui/StatusChip.tsx`
- `apps/web/src/components/ui/Switch.tsx`
- `apps/web/src/components/ui/Toolbar.tsx`
- `apps/web/src/components/ui/index.ts`
- `apps/web/src/i18n/ar.json`
- and 110 more
Tests:
- `apps/web/e2e/w2-register-views.spec.ts`
- `apps/web/src/components/Select.test.tsx`
- `apps/web/src/components/ui/chooser.test.tsx`
- `apps/web/src/components/ui/chooserSelect.test.tsx`
- `apps/web/src/components/ui/stage2.test.tsx`
- `apps/web/src/components/ui/ui.test.tsx`
- `apps/web/src/pages/docsRegistersSnags.test.tsx`
- `apps/web/src/pages/invitations.test.tsx`
- `apps/web/src/pages/matrixCoverage.test.tsx`
- `apps/web/src/pages/p4c.test.tsx`
- `apps/web/src/pages/phase3a.test.tsx`
- `apps/web/src/pages/phase3b.test.tsx`
- `apps/web/src/pages/recycleBin.test.tsx`
- `apps/web/src/pages/registerCalendar.test.tsx`
- `apps/web/src/pages/registerChart.test.tsx`
- `apps/web/src/pages/registerLayouts.test.tsx`
- `apps/web/src/pages/registerPivot.test.tsx`
- `apps/web/src/pages/settings/AlertRules.test.tsx`
- `apps/web/src/pages/settings/Lists.panels.test.tsx`
- `apps/web/src/pages/settings/TaskSourceRules.test.tsx`
- `apps/web/src/pages/settings/wf/conditionsChooser.test.tsx`
- `apps/web/src/pages/studio.test.tsx`
- `apps/web/src/pages/studioColumns.test.tsx`
- `apps/web/src/pages/studioLists.test.tsx`
- `apps/web/src/pages/warehouseLogistics.test.tsx`
- `apps/web/src/test/chooser.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-select-chooser-part7.md`
- `docs/changelog-fragments/2026-11-29-select-chooser-part8.md`
- `docs/changelog-fragments/2026-12-03-chooser-p2.md`
- `docs/changelog-fragments/2026-12-03-chooser-p3.md`
- `docs/changelog-fragments/2026-12-03-chooser-p4.md`
- `docs/changelog-fragments/2026-12-03-chooser-p5.md`
- `docs/changelog-fragments/2026-12-03-chooser-p6.md`
