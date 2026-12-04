# Per-field hint text from Settings (records UX 6)

Spec note for PR #1069, extracted from the diff against its base branch (`feat/bulk-entry`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Per-field hint text from Settings (records UX 6)
- Base branch: `feat/bulk-entry`
- Size: 19 files changed, 319 insertions(+), 25 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1104_field_hints.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- ui.field_hints_register
- ui.field_hints_field
- ui.field_hints_en
- ui.field_hints_ar
- ui.field_hints_add
- ui.field_hints_remove
- ui.field_hints_title
- ui.field_hints_note
- ui.field_hints_enabled

## Strings added (key names)
- en (9): field_hints_title, field_hints_note, field_hints_enabled, field_hints_register, field_hints_field, field_hints_en, field_hints_ar, field_hints_add, field_hints_remove
- ar (9): field_hints_title, field_hints_note, field_hints_enabled, field_hints_register, field_hints_field, field_hints_en, field_hints_ar, field_hints_add, field_hints_remove

## Tests added
- fieldHint (`apps/web/src/lib/fieldHint.test.ts`)
- answers in the reader language, with English as the fallback (`apps/web/src/lib/fieldHint.test.ts`)
- is empty when there is none or the switch is off (`apps/web/src/lib/fieldHint.test.ts`)
- saves the field_hints switches (`apps/web/src/pages/interfaceSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1104_field_hints/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RejectDialog.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/fieldHint.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1104_field_hints.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/lib/fieldHint.test.ts`
- `apps/web/src/pages/interfaceSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-field-hints.md`
- `docs/ops/field-hints.md`
