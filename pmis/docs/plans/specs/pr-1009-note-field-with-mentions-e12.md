# Note field with mentions (E12)

Spec note for PR #1009, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Note field with mentions (E12)
- Base branch: `main`
- Size: 18 files changed, 379 insertions(+), 73 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1100_note_field.sql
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
- en (1): type_note
- ar (1): type_note

## Tests added
- E12 note field (`apps/api/test/note-field.test.ts`)
- the column admin knows the type (`apps/api/test/note-field.test.ts`)
- notifies a named reader once per change, never a person who cannot read, and the field shows as a note (`apps/api/test/note-field.test.ts`)
- E12 note field (`apps/web/src/components/noteField.test.tsx`)
- is a long text box, offers people after "@" and writes their ID token (`apps/web/src/components/noteField.test.tsx`)
- a plain text field stays a one-line input (`apps/web/src/components/noteField.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1100_note_field/migration.sql`
- `apps/api/src/registers/register-columns.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/ColumnDialog.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RegisterFields.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `contracts/openapi.yaml`
- `db/sql/1100_note_field.sql`
Tests:
- `apps/api/test/note-field.test.ts`
- `apps/web/src/components/noteField.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-note-field.md`
- `docs/ops/note-field.md`
