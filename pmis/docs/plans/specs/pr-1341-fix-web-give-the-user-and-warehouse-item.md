# fix(web): give the user and warehouse item inputs an accessible name

Spec note for PR #1341, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: fix(web): give the user and warehouse item inputs an accessible name
- Base branch: `main`
- Size: 3 files changed, 26 insertions(+), 2 deletions(-)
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
- register inputs with no visible label have an accessible name (`apps/web/src/components/registerInputLabels.test.tsx`)
- the user picker is named by its search hint (`apps/web/src/components/registerInputLabels.test.tsx`)
- the warehouse item input is named by the item code label (`apps/web/src/components/registerInputLabels.test.tsx`)

## Files
Code:
- `apps/web/src/components/RegisterFields.tsx`
Tests:
- `apps/web/src/components/registerInputLabels.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-register-input-labels.md`
