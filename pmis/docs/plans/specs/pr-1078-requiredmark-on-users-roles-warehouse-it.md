# RequiredMark on Users, Roles, Warehouse item and Assign forms

Spec note for PR #1078, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: RequiredMark on Users, Roles, Warehouse item and Assign forms
- Base branch: `main`
- Size: 9 files changed, 52 insertions(+), 7 deletions(-)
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
- RequiredMark on the admin forms (`apps/web/src/pages/requiredMarks.test.tsx`)
- the role dialog marks the code and the English name, not the Arabic name (`apps/web/src/pages/requiredMarks.test.tsx`)
- the new user dialog marks the name and the email, not the phone (`apps/web/src/pages/requiredMarks.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/AssignDialog.tsx`
- `apps/web/src/components/UserDialogs.tsx`
- `apps/web/src/pages/Roles.tsx`
- `apps/web/src/pages/Warehouse.tsx`
Tests:
- `apps/web/src/pages/requiredMarks.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-required-marks-admin.md`
- `docs/ops/required-marks-admin.md`
