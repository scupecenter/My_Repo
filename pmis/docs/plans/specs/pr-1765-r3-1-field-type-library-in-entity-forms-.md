# R3-1: field-type library in entity forms (family 1: Manual items, Absence, Announcements)

Spec note for PR #1765, extracted from the diff against its base branch (`feat/e1-field-type-library`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-1: field-type library in entity forms (family 1: Manual items, Absence, Announcements)
- Base branch: `feat/e1-field-type-library`
- Size: 11 files changed, 252 insertions(+), 77 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- a screen can give a field its own test id, limits and hint, and a one-column layout (R3-1) (`apps/web/src/components/EntityForm.test.tsx`)
- PlainInput screen kinds (R3-1) (`apps/web/src/components/PlainInput.test.tsx`)
- long text keeps the limit and reports the text (`apps/web/src/components/PlainInput.test.tsx`)
- yes/no is a checkbox with the value true or empty (`apps/web/src/components/PlainInput.test.tsx`)
- a list shows only the screen options, no empty one (`apps/web/src/components/PlainInput.test.tsx`)
- radio, time and search controls report the change, keep the name and the key handler (`apps/web/src/components/PlainInput.test.tsx`)
- a list option keeps its own test id and title (`apps/web/src/components/PlainInput.test.tsx`)
- a list can group options under an optgroup (`apps/web/src/components/PlainInput.test.tsx`)
- a file control gives the file and a reset (`apps/web/src/components/PlainInput.test.tsx`)

## Files
Code:
- `apps/web/src/components/EntityForm.tsx`
- `apps/web/src/components/P4cPanels.tsx`
- `apps/web/src/components/fieldTypeLibrary.tsx`
- `apps/web/src/pages/Absence.tsx`
- `apps/web/src/pages/Announcements.tsx`
- `apps/web/src/pages/ManualItems.tsx`
Tests:
- `apps/web/src/components/EntityForm.test.tsx`
- `apps/web/src/components/PlainInput.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-r31-field-type-entity.md`
