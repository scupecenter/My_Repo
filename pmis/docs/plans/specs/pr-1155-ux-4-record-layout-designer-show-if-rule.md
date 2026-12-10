# UX-4 record layout designer: show-if rule per register column

Spec note for PR #1155, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: UX-4 record layout designer: show-if rule per register column
- Base branch: `main`
- Size: 24 files changed, 682 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1002_register_show_if.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PUT /:key/fields/:code/show-if (`apps/api/src/registers/register-columns.controller.ts`)

## Contract paths added
- /registers/{register_key}/fields/{code}/show-if

## Schema models added
- none

## Settings keys referenced
- regcols.section
- regcols.import_aliases
- regcols.default_value
- regcols.prefill_from_last
- regcols.usage
- lists.status
- regcols.saved

## Strings added (key names)
- en (21): title, note, when, field, op, value, value_list, remove, add, states, roles, op_eq, op_ne, op_in, op_filled, op_empty, state_new, column, edit, none, clear
- ar (21): title, note, when, field, op, value, value_list, remove, add, states, roles, op_eq, op_ne, op_in, op_filled, op_empty, state_new, column, edit, none, clear

## Tests added
- show-if rule of a column (1002, UX-4): display only (`apps/api/test/register-columns.test.ts`)
- sets, serves to the form, validates, clears, is admin only, and the server ignores it when saving a record (`apps/api/test/register-columns.test.ts`)
- the record form hides a column by its show-if rule (UX-4) (`apps/web/src/components/showIfDrawer.test.tsx`)
- hides the column when the rule does not hold and shows it again when cleared; display only (`apps/web/src/components/showIfDrawer.test.tsx`)
- show-if rule (UX-4, display only) (`apps/web/src/lib/showIf.test.ts`)
- shows a field with no rule, and a required field whatever the rule says (`apps/web/src/lib/showIf.test.ts`)
- by value: eq, ne, in, filled, empty, on text and on multi-values (`apps/web/src/lib/showIf.test.ts`)
- state and role must both hold with the values (`apps/web/src/lib/showIf.test.ts`)
- register columns (1002, UX-4): the show-if rule of a column (`apps/web/src/pages/registerColumns.test.tsx`)
- is admin only, is set from the column list, reaches the register definition and can be cleared (`apps/web/src/pages/registerColumns.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1002_register_show_if/migration.sql`
- `apps/api/src/registers/register-columns.controller.ts`
- `apps/api/src/registers/register-columns.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/registerColumns.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/ShowIfEditor.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/showIf.ts`
- `apps/web/src/mocks/handlers.registerColumns.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `contracts/openapi.yaml`
- `db/sql/1002_register_show_if.sql`
Tests:
- `apps/api/test/register-columns.test.ts`
- `apps/web/src/components/showIfDrawer.test.tsx`
- `apps/web/src/lib/showIf.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/registerColumns.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-pr-1155.md`
