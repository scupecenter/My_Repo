# Registers widening: the default column width is a setting (SUP-81, 0.15.3816)

Spec note for PR #1987, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Registers widening: the default column width is a setting (SUP-81, 0.15.3816)
- Base branch: `main`
- Size: 21 files changed, 580 insertions(+), 175 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3816_register_column_width.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PUT /:key/fields/:code/width (`apps/api/src/registers/register-columns.controller.ts`)

## Contract paths added
- /registers/{register_key}/fields/{code}/width

## Schema models added
- none

## Settings keys referenced
- regcols.section
- regcols.import_aliases
- regcols.default_value
- regcols.prefill_from_last
- regcols.width_col
- regcols.usage
- lists.status
- regcols.width_edit
- regcols.width_title
- regcols.saved
- regcols.width_note
- regcols.width_clear

## Strings added (key names)
- en (5): width_edit, width_col, width_title, width_note, width_clear
- ar (5): width_edit, width_col, width_title, width_note, width_clear

## Tests added
- default display width of a column (3816, SUP-81) (`apps/api/test/register-columns.test.ts`)
- sets, clears, is admin only, guarded by If-Match, bounded 40..1200 and audited; a record is never touched (`apps/api/test/register-columns.test.ts`)
- register columns (0.15.3816, SUP-81): the default display width of a column (`apps/web/src/pages/registerColumns.test.tsx`)
- is admin only, is set from the column list, reaches the register table default and can be cleared (`apps/web/src/pages/registerColumns.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3816_register_column_width/migration.sql`
- `apps/api/src/registers/register-columns.controller.ts`
- `apps/api/src/registers/register-columns.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/registerColumns.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.registerColumns.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `contracts/openapi.yaml`
- `db/sql/3816_register_column_width.sql`
Tests:
- `apps/api/test/register-columns.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/registerColumns.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-registers-widening-build.md`
- `docs/changelog-fragments/2026-12-02-registers-widening-spec.md`
- `docs/specs/registers-widening.md`
