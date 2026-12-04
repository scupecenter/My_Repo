# PR 2224: DS-4 stage 1: Button, StatusChip and Toolbar primitives

Status: built in this draft PR (branch `feat/ds4-rollout-p4c`). CI is the gate; nothing was run locally by the writer of this note.

## What the PR changes
- `pmis/apps/web/e2e`: 4 file(s)
- `pmis/apps/web/src`: 101 file(s)

Migrations touched: 0.

## Commits
- DS-4 rollout batch 5: Chooser disabled/invalid/inputId and the P4cPanels link pickers
- DS-4 rollout batch 4: seven more data-driven selects to Combobox
- DS-4 rollout batch 3: data-driven pickers (regions, sites, registers, fields, templates, log filters) to Combobox
- DS-4 rollout batch 2: AlertRules, ColumnDialog, StudioAddColumn selects to Combobox
- DS-4 rollout batch 1: Warehouse data-driven selects to Combobox
- DS-4 stage 2b: the one Chooser; Combobox and PeoplePicker call it
- Switch on the per-row on/off flags in Settings tables
- Keep the four security settings screens out of the Switch rollout
- DS-4 stage 2a: Switch on every Settings on/off option (83 on 45 screens)
- DS-4 stage 2a: Switch, Input, Badge; Switch on Settings register rules
- DS-4 stage 1: Button, StatusChip and Toolbar primitives

## Not covered
This note is derived from the diff and the commit subjects. Behaviour, defaults and owner decisions are those in the code and the PR description.
