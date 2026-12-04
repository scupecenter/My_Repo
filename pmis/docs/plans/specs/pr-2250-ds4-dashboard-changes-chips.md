# PR 2250: DS-4 stage 1: Button, StatusChip and Toolbar primitives

Status: built in this draft PR (branch `ds4/dashboard-changes-chips`). CI is the gate; nothing was run locally by the writer of this note.

## What the PR changes
- `pmis/apps/web/e2e`: 2 file(s)
- `pmis/apps/web/src`: 131 file(s)

Migrations touched: 0.

## Commits
- DS-4 batch 5: changes and actions dashboard card on StatusChip
- DS-4 batch 4: quality dashboard card on StatusChip
- DS-4 batch 3: L4 dashboard card on StatusChip
- DS-4 batch 2: permits dashboard card on StatusChip
- DS-4 batch 1: intake review queue on Button and StatusChip
- DS-4 LI-4: the remaining people selects (message recipient, access explanation, access guide, task holder) use the Chooser
- DS-4 LI-1: every on/off setting checkbox is a Switch (103 on 60 files), list in docs, HANDOVER, fragment
- DS-4 stage 2b: the one Chooser; Combobox and PeoplePicker call it
- Switch on the per-row on/off flags in Settings tables
- Keep the four security settings screens out of the Switch rollout
- DS-4 stage 2a: Switch on every Settings on/off option (83 on 45 screens)
- DS-4 stage 2a: Switch, Input, Badge; Switch on Settings register rules

## Not covered
This note is derived from the diff and the commit subjects. Behaviour, defaults and owner decisions are those in the code and the PR description.
