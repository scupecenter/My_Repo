# Bulk approve, count preview and select all matching (records UX 1)

Spec note for PR #1065, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Bulk approve, count preview and select all matching (records UX 1)
- Base branch: `main`
- Size: 19 files changed, 395 insertions(+), 72 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1103_bulk_entry.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- ui.bulk_entry_title
- ui.bulk_entry_note
- ui.bulk_entry_approve_selected
- ui.bulk_entry_preview_counts
- ui.bulk_entry_select_matching

## Strings added (key names)
- en (9): bulk_preview, bulk_title_approve, approve_selected, select_matching, bulk_entry_title, bulk_entry_note, bulk_entry_approve_selected, bulk_entry_preview_counts, bulk_entry_select_matching
- ar (9): bulk_preview, bulk_title_approve, approve_selected, select_matching, bulk_entry_title, bulk_entry_note, bulk_entry_approve_selected, bulk_entry_preview_counts, bulk_entry_select_matching

## Tests added
- the bulk_entry section (1103): switches, closed, saved on its own (`apps/api/test/ui-features.test.ts`)
- saves the bulk_entry switches (`apps/web/src/pages/interfaceSettings.test.tsx`)
- bulk void shows how many of the selected records can be voided before the reason (1103) (`apps/web/src/pages/registerLocks.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1103_bulk_entry/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/BulkConfirmDialog.tsx`
- `apps/web/src/components/RejectDialog.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1103_bulk_entry.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/interfaceSettings.test.tsx`
- `apps/web/src/pages/registerLocks.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-bulk-entry.md`
- `docs/ops/bulk-entry.md`
