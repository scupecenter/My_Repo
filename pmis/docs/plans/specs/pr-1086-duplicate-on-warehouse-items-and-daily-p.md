# Duplicate on Warehouse items and Daily Plan rows

Spec note for PR #1086, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Duplicate on Warehouse items and Daily Plan rows
- Base branch: `main`
- Size: 17 files changed, 118 insertions(+), 8 deletions(-)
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
- none

## Strings added (key names)
- en (2): copy_next, copied_next
- ar (2): copy_next, copied_next

## Tests added
- copies a row to the next working day (`apps/web/src/pages/dailyPlan.test.tsx`)
- RequiredMark on the admin forms (`apps/web/src/pages/requiredMarks.test.tsx`)
- the role dialog marks the code and the English name, not the Arabic name (`apps/web/src/pages/requiredMarks.test.tsx`)
- the new user dialog marks the name and the email, not the phone (`apps/web/src/pages/requiredMarks.test.tsx`)
- duplicates an item into the new-item form with the code left blank (`apps/web/src/pages/warehouse.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/AssignDialog.tsx`
- `apps/web/src/components/UserDialogs.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/Roles.tsx`
- `apps/web/src/pages/Warehouse.tsx`
Tests:
- `apps/web/src/pages/dailyPlan.test.tsx`
- `apps/web/src/pages/requiredMarks.test.tsx`
- `apps/web/src/pages/warehouse.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-duplicate-record.md`
- `docs/changelog-fragments/2026-11-29-required-marks-admin.md`
- `docs/ops/duplicate-record.md`
- `docs/ops/required-marks-admin.md`
