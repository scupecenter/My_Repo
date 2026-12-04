# feat(web): dialogs on FormDialog, batch 1 (unification decision 4)

Spec note for PR #1089, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): dialogs on FormDialog, batch 1 (unification decision 4)
- Base branch: `main`
- Size: 8 files changed, 86 insertions(+), 49 deletions(-)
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
- FormDialog (`apps/web/src/components/FormDialog.test.tsx`)
- keeps a moved dialog's older testids through the ids map (`apps/web/src/components/FormDialog.test.tsx`)
- honours a custom reason label and a longer minimum (`apps/web/src/components/FormDialog.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/AdminApproveDialog.tsx`
- `apps/web/src/components/BulkSetFieldDialog.tsx`
- `apps/web/src/components/FormDialog.tsx`
- `apps/web/src/components/RejectDialog.tsx`
Tests:
- `apps/web/src/components/FormDialog.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-formdialog-batch-1.md`
