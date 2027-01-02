# DS-12 slice 2: Field for the divorced htmlFor labels

Spec note for PR #1853, extracted from the diff against its base branch (`feat/ds12-field-slice1`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DS-12 slice 2: Field for the divorced htmlFor labels
- Base branch: `feat/ds12-field-slice1`
- Size: 17 files changed, 156 insertions(+), 95 deletions(-)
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
- ops.limits
- board.wip_limit_label
- board.wip_none
- login.title
- oplimits.custom
- oplimits.default
- oplimits.range
- oplimits.bad_value
- structp.who_proposes
- structp.who_approves
- structp.two_person
- structp.max_items
- training.text_en
- training.text_ar

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- renders the suffix beside the control and still wires the label (`apps/web/src/components/ui/field.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/ui/Field.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/ConfigChanges.tsx`
- `apps/web/src/pages/settings/DuplicateRows.tsx`
- `apps/web/src/pages/settings/Imports.tsx`
- `apps/web/src/pages/settings/KanbanWip.tsx`
- `apps/web/src/pages/settings/LoginPage.tsx`
- `apps/web/src/pages/settings/LoginScreenSettings.tsx`
- `apps/web/src/pages/settings/OpsLimits.tsx`
- `apps/web/src/pages/settings/StructurePolicyCard.tsx`
- `apps/web/src/pages/settings/TrainingMode.tsx`
Tests:
- `apps/web/src/components/ui/field.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-ds12-field-slice2.md`
