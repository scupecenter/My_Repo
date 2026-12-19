# DS-4 stage 3: menus batch (TableKit header, Studio column actions, Studio add menu)

Spec note for PR #1243, extracted from the diff against its base branch (`feat/ds4-stage3-menu`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DS-4 stage 3: menus batch (TableKit header, Studio column actions, Studio add menu)
- Base branch: `feat/ds4-stage3-menu`
- Size: 166 files changed, 1437 insertions(+), 1068 deletions(-)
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
- accex.user
- accex.pick_user
- picker.none
- rules.floor
- as.no_cards
- cal.name_en
- cal.name_ar
- cal.kind
- cal.kind_national
- cal.kind_religious
- cal.tentative
- threads.enabled
- threads.enabled_note
- threads.notify
- threads.notify_note
- custreg.name_en
- custreg.name_ar
- custreg.site_scoped
- custreg.multiple
- dca.all_cards
- dca.remember
- ddf.enabled
- ddf.banner
- des.na_label
- des.empty_actions
- dkb.card_keys
- dkb.still
- dnf.grouping
- dnf.arabic_digits
- dpr.filter_header
- and 122 more

## Strings added (key names)
- en (4): recent, create_new, fewer, saved
- ar (4): recent, create_new, fewer, saved

## Tests added
- HeaderMenu (DS-4 stage 3 menus) (`apps/web/src/components/TableKit.test.tsx`)
- opens from its column trigger and runs the item after closing (`apps/web/src/components/TableKit.test.tsx`)
- renders no trigger when the column has no items (`apps/web/src/components/TableKit.test.tsx`)
- Chooser (`apps/web/src/components/ui/chooser.test.tsx`)
- filters as you type, groups, and picks with the keyboard (`apps/web/src/components/ui/chooser.test.tsx`)
- shows chips with +N past the limit and expands (`apps/web/src/components/ui/chooser.test.tsx`)
- does not pick a disabled option, remembers recents, offers create (`apps/web/src/components/ui/chooser.test.tsx`)
- Field (`apps/web/src/components/ui/field.test.tsx`)
- ties label, hint and error to the control (`apps/web/src/components/ui/field.test.tsx`)
- keeps an id the control already has and omits empty notes (`apps/web/src/components/ui/field.test.tsx`)
- Menu (DS-4 stage 3) (`apps/web/src/components/ui/menu.test.tsx`)
- opens on click, runs the chosen item after closing, and skips disabled items with the arrow keys (`apps/web/src/components/ui/menu.test.tsx`)
- keeps a screen's panel metrics when it passes its own width (`apps/web/src/components/ui/menu.test.tsx`)
- closes on Escape (`apps/web/src/components/ui/menu.test.tsx`)
- Menu links and grid (DS-4 stage 3) (`apps/web/src/components/ui/menu.test.tsx`)
- an item with `to` is a router link, closes the menu and runs onSelect (`apps/web/src/components/ui/menu.test.tsx`)
- the grid look filters the items by the search text and shows the none line (`apps/web/src/components/ui/menu.test.tsx`)
- Tooltip (DS-4 stage 3) (`apps/web/src/components/ui/menu.test.tsx`)
- renders only the child when the text is empty (`apps/web/src/components/ui/menu.test.tsx`)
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
- `apps/web/src/components/AccessGuide.tsx`
- `apps/web/src/components/AssignmentPanels.tsx`
- `apps/web/src/components/ChangePreview.tsx`
- `apps/web/src/components/ColumnDialog.tsx`
- `apps/web/src/components/Combobox.tsx`
- `apps/web/src/components/CompanyContactsDocuments.tsx`
- `apps/web/src/components/DisplayExtrasCard.tsx`
- `apps/web/src/components/DocSlots.tsx`
- `apps/web/src/components/FieldTripSection.tsx`
- `apps/web/src/components/FindReplaceDialog.tsx`
- `apps/web/src/components/HistoricalLoadOption.tsx`
- `apps/web/src/components/InviteDialog.tsx`
- `apps/web/src/components/LayoutPanel.tsx`
- `apps/web/src/components/NotificationPersonalCard.tsx`
- `apps/web/src/components/NotificationPrefsSection.tsx`
- `apps/web/src/components/PageHeader.tsx`
- `apps/web/src/components/PeopleAdmin.tsx`
- `apps/web/src/components/PeoplePicker.tsx`
- `apps/web/src/components/RegisterFields.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/SavedViews.tsx`
- `apps/web/src/components/ScopePicker.tsx`
- `apps/web/src/components/SiteDocuments.tsx`
- `apps/web/src/components/SiteFields.tsx`
- `apps/web/src/components/SitesTimeline.tsx`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/components/TemplateExportMenu.tsx`
- `apps/web/src/components/WorkflowLocks.tsx`
- `apps/web/src/components/ui/Badge.tsx`
- `apps/web/src/components/ui/Button.tsx`
- `apps/web/src/components/ui/Chooser.tsx`
- `apps/web/src/components/ui/Field.tsx`
- `apps/web/src/components/ui/Input.tsx`
- `apps/web/src/components/ui/Menu.tsx`
- `apps/web/src/components/ui/StatusChip.tsx`
- `apps/web/src/components/ui/Switch.tsx`
- `apps/web/src/components/ui/Toolbar.tsx`
- `apps/web/src/components/ui/Tooltip.tsx`
- `apps/web/src/components/ui/index.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/AsBuiltItems.tsx`
- `apps/web/src/pages/Assignments.tsx`
- `apps/web/src/pages/Delegation.tsx`
- `apps/web/src/pages/Matrix.tsx`
- `apps/web/src/pages/Messages.tsx`
- `apps/web/src/pages/Profile.tsx`
- `apps/web/src/pages/Profiles.tsx`
- `apps/web/src/pages/Reconciliation.tsx`
- `apps/web/src/pages/ReportBuilder.tsx`
- `apps/web/src/pages/Roles.tsx`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/TemplateMapping.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
- `apps/web/src/pages/dashboardWidgets.tsx`
- `apps/web/src/pages/settings/AccessExplanation.tsx`
- `apps/web/src/pages/settings/AlertRules.tsx`
- and 83 more
Tests:
- `apps/web/e2e/messages.spec.ts`
- `apps/web/e2e/screenshotsMsg.spec.ts`
- `apps/web/src/components/TableKit.test.tsx`
- `apps/web/src/components/taskTiming.test.tsx`
- `apps/web/src/components/ui/chooser.test.tsx`
- `apps/web/src/components/ui/field.test.tsx`
- `apps/web/src/components/ui/menu.test.tsx`
- `apps/web/src/components/ui/stage2.test.tsx`
- `apps/web/src/components/ui/ui.test.tsx`
- `apps/web/src/pages/accessGuide.test.tsx`
- `apps/web/src/pages/exportSchedules.test.tsx`
- `apps/web/src/pages/messagesAnnouncements.test.tsx`
- `apps/web/src/pages/settings/AccessTransparency.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-ds12-field-labels.md`
- `docs/changelog-fragments/2026-12-03-ds4-chooser-people.md`
- `docs/changelog-fragments/2026-12-03-ds4-menus-b.md`
- `docs/changelog-fragments/2026-12-03-ds4-switch-rollout.md`
- `docs/changelog-fragments/2026-12-03-pr-1204.md`
- `docs/reference/ds4-chooser-people-rollout.md`
- `docs/reference/ds4-switch-rollout.md`
