# PR 2254: DS-4 stage 1: Button, StatusChip and Toolbar primitives

Status: built in this draft PR (branch `ds4/automation-centre-buttons`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- DS-4 batch 9: automation centre on Button
- DS-4 batch 8: item columns settings on Button
- DS-4 batch 7: report builder on Button
- DS-4 batch 6: main operations dashboard card on StatusChip
- DS-4 batch 5: changes and actions dashboard card on StatusChip
- DS-4 batch 4: quality dashboard card on StatusChip
- DS-4 batch 3: L4 dashboard card on StatusChip
- DS-4 batch 2: permits dashboard card on StatusChip
- DS-4 batch 1: intake review queue on Button and StatusChip
- DS-4 LI-4: the remaining people selects (message recipient, access explanation, access guide, task holder) use the Chooser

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
- and 118 more

API code:
- none

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: `accex.pick_user`, `accex.user`, `automation.dry`, `automation.dry_tip`, `automation.log`, `automation.log_tip`, `automation.use`, `availability.label`.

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
