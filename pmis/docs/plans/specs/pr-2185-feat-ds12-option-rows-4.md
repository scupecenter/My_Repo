# PR 2185: DS-4 stage 1: Button, StatusChip and Toolbar primitives

Status: built in this draft PR (branch `feat/ds12-option-rows-4`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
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

## Where it changes
Web screens and components:
- `apps/web/src/components/Combobox.tsx`
- `apps/web/src/components/PeoplePicker.tsx`
- `apps/web/src/components/ui/Badge.tsx`
- `apps/web/src/components/ui/Button.tsx`
- `apps/web/src/components/ui/Chooser.tsx`
- `apps/web/src/components/ui/Field.tsx`
- `apps/web/src/components/ui/Input.tsx`
- `apps/web/src/components/ui/OptionRow.tsx`
- `apps/web/src/components/ui/StatusChip.tsx`
- `apps/web/src/components/ui/Switch.tsx`
- and 109 more

API code:
- none

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: `apitokens.enable`, `apitokens.enable_note`, `apitokens.show_all`, `as.no_cards`, `as.show`, `as.zip_limit`, `availability.label`, `availability.note`.

## Language
New EN keys: 5. New AR keys: 5.

## Tests
- `apps/web/src/components/ui/chooser.test.tsx`
- `apps/web/src/components/ui/field.test.tsx`
- `apps/web/src/components/ui/optionrow.test.tsx`
- `apps/web/src/components/ui/stage2.test.tsx`
- `apps/web/src/components/ui/ui.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
