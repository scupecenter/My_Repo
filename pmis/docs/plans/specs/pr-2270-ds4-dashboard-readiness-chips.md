# PR 2270: DS-4 stage 1: Button, StatusChip and Toolbar primitives

Status: built in this draft PR (branch `ds4/dashboard-readiness-chips`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- DS-4 batch 24: readiness dashboard cards on StatusChip
- DS-4 batch 23: finance dashboard card on StatusChip
- DS-4 batch 22: approvals dashboard card on StatusChip
- DS-4 batch 21: warehouse stock dashboard card on Button and StatusChip
- DS-4 batch 20: config changes log on Button
- DS-4 batch 19: task source rules settings on Button
- DS-4 batch 18: finance budgets settings on Button
- DS-4 batch 17: palette chips on the new StatusChip tones
- DS-4 batch 16: button-styled links on the Button link variant
- DS-4: Button link variant and the five palette StatusChip tones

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
- and 127 more

API code:
- none

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: `accex.pick_user`, `accex.user`, `automation.dry`, `automation.dry_tip`, `automation.log`, `automation.log_tip`, `automation.manage`, `automation.use`.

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
