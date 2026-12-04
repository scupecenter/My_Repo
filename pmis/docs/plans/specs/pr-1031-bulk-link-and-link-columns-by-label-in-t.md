# Bulk link and link columns by label in the upload (R3-31)

Spec note for PR #1031, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Bulk link and link columns by label in the upload (R3-31)
- Base branch: `main`
- Size: 16 files changed, 463 insertions(+), 1 deletion(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1102_import_link_labels.sql
- Contract (`contracts/openapi.yaml`): changed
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
- en (13): bulk_link, bulk_link_title, bulk_link_hint, bulk_link_field, bulk_link_pick, bulk_link_mode, bulk_link_link, bulk_link_unlink, bulk_link_target, bulk_link_target_pick, bulk_link_preview, bulk_link_apply_link, bulk_link_apply_unlink
- ar (13): bulk_link, bulk_link_title, bulk_link_hint, bulk_link_field, bulk_link_pick, bulk_link_mode, bulk_link_link, bulk_link_unlink, bulk_link_target, bulk_link_target_pick, bulk_link_preview, bulk_link_apply_link, bulk_link_apply_unlink

## Tests added
- imp_link_resolve (1102) (`apps/api/test/import-link-labels.test.ts`)
- a label of one record becomes its id (case and spaces ignored), an id and a blank stay (`apps/api/test/import-link-labels.test.ts`)
- no match and several matches are cell errors, and the cell is dropped, never guessed (`apps/api/test/import-link-labels.test.ts`)
- Bulk link (`apps/web/src/pages/bulkLink.test.tsx`)
- links the selected records to one record, with a preview, and can clear the link (`apps/web/src/pages/bulkLink.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1102_import_link_labels/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/BulkLinkDialog.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Register.tsx`
- `contracts/openapi.yaml`
- `db/sql/1102_import_link_labels.sql`
Tests:
- `apps/api/test/import-link-labels.test.ts`
- `apps/web/src/pages/bulkLink.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-bulk-link.md`
- `docs/ops/bulk-link.md`
