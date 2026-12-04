# PR 2185: DS-4 stage 1: Button, StatusChip and Toolbar primitives

Status: built in this draft PR (branch `feat/ds12-option-rows-4`). CI is the gate; nothing was run locally by the writer of this note.

## What the PR changes
- `pmis/apps/web/src`: 124 file(s)

Migrations touched: 0.

## Commits
- docs(changelog): fragment for #2185
- DS-12 slice 5b: ScopeFlags columns and MeasureRuleEditor unknown-task rows through OptionRow
- DS-12 slice 5: last label-wrapped option rows through OptionRow/OptionChip (title prop added to OptionRow)
- DS-12 slice 4: remaining label-wrapped checkbox rows in Settings go through OptionRow (13 screens)
- DS-12 close: OptionCard for the brand picker, accessible logo upload
- DS-12 slice 3: OptionRow/OptionChip/OptionGroup for the Settings option rows
- DS-12 slice 2: Field for the divorced htmlFor labels
- DS-12 slice 1: Field component across Settings raw label blocks
- DS-12: Field in 115 Settings labels, EmptyState in 4 lists
- DS-12: the Field component (label above, hint, error, linked)
- DS-4 stage 2b: the one Chooser; Combobox and PeoplePicker call it
- Switch on the per-row on/off flags in Settings tables

## Not covered
This note is derived from the diff and the commit subjects. Behaviour, defaults and owner decisions are those in the code and the PR description.
