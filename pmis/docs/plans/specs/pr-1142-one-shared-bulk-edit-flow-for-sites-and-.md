# One shared bulk-edit flow for Sites and registers

Spec note for PR #1142, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: One shared bulk-edit flow for Sites and registers
- Base branch: `main`
- Size: 13 files changed, 285 insertions(+), 197 deletions(-)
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
- en (10): bulk_set_field, bulk_set_pick, bulk_set_apply, bulk_no_fields, bulk_preview, bulk_clear_note, bulk_skip_no_edit, bulk_skip_locked, bulk_skip_unchanged, bulk_skip_already_empty
- ar (10): bulk_set_field, bulk_set_pick, bulk_set_apply, bulk_no_fields, bulk_preview, bulk_clear_note, bulk_skip_no_edit, bulk_skip_locked, bulk_skip_unchanged, bulk_skip_already_empty

## Tests added
- none

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/BulkEditFlow.tsx`
- `apps/web/src/components/BulkSetFieldDialog.tsx`
- `apps/web/src/components/RegisterBulkEdit.tsx`
- `apps/web/src/components/SitesBulkEdit.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/src/lib/unsavedGuardCoverage.test.ts`
- `apps/web/src/pages/registerActivityBulk.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-bulk-edit-flow.md`
- `docs/ops/bulk-edit-flow.md`
