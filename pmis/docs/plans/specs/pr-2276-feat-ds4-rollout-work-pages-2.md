# PR 2276: DS-4 stage 1: Button, StatusChip and Toolbar primitives

Status: built in this draft PR (branch `feat/ds4-rollout-work-pages-2`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- DS-4 rollout: dashboardWidgets toolbar on Button
- DS-4 rollout (work pages 2): Button and StatusChip on approvals, items, sites, batches, report builder, library, dashboard panels
- DS-4 LI-4: the remaining people selects (message recipient, access explanation, access guide, task holder) use the Chooser
- DS-4 LI-1: every on/off setting checkbox is a Switch (103 on 60 files), list in docs, HANDOVER, fragment
- DS-4 stage 2b: the one Chooser; Combobox and PeoplePicker call it
- Switch on the per-row on/off flags in Settings tables
- Keep the four security settings screens out of the Switch rollout
- DS-4 stage 2a: Switch on every Settings on/off option (83 on 45 screens)
- DS-4 stage 2a: Switch, Input, Badge; Switch on Settings register rules
- DS-4 stage 1: Button, StatusChip and Toolbar primitives

## Where it changes
Web screens and components:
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
- and 120 more

API code:
- none

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: `accex.pick_user`, `accex.user`, `availability.label`, `availability.note`, `cal.tentative`, `custreg.multiple`, `custreg.site_scoped`, `dca.all_cards`.

## Language
New EN keys: 4. New AR keys: 4.

## Tests
- `apps/web/src/components/taskTiming.test.tsx`
- `apps/web/src/components/ui/chooser.test.tsx`
- `apps/web/src/components/ui/stage2.test.tsx`
- `apps/web/src/components/ui/ui.test.tsx`
- `apps/web/src/pages/accessGuide.test.tsx`
- `apps/web/src/pages/exportSchedules.test.tsx`
- `apps/web/src/pages/messagesAnnouncements.test.tsx`
- `apps/web/src/pages/settings/AccessTransparency.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
