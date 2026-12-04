# feat(web): R3-1 family 4, bulk edit, find/replace, freeze, departments and assign dialog use the field-type library

Spec note for PR #1832, extracted from the diff against its base branch (`feat/r3-1-entity-forms`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): R3-1 family 4, bulk edit, find/replace, freeze, departments and assign dialog use the field-type library
- Base branch: `feat/r3-1-entity-forms`
- Size: 12 files changed, 80 insertions(+), 48 deletions(-)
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
- none

## Files
Code:
- `apps/web/src/components/AssignDialog.tsx`
- `apps/web/src/components/FindReplaceDialog.tsx`
- `apps/web/src/components/FreezePanel.tsx`
- `apps/web/src/components/LegacyConversion.tsx`
- `apps/web/src/components/SitesBulkEdit.tsx`
- `apps/web/src/pages/Assignments.tsx`
- `apps/web/src/pages/Departments.tsx`
- `apps/web/src/pages/Inbox.tsx`
- `apps/web/src/pages/Sites.tsx`
Tests:
- none
Docs:
- `docs/changelog-fragments/2026-12-02-r3-1-admin-forms.md`
