# feat: required-if and default-from per register column (N-084 part 2, 0970)

Spec note for PR #1066, extracted from the diff against its base branch (`feat/form-logic`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: required-if and default-from per register column (N-084 part 2, 0970)
- Base branch: `feat/form-logic`
- Size: 23 files changed, 742 insertions(+), 82 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0970_field_logic.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PUT /:key/fields/:code/logic (`apps/api/src/registers/register-columns.controller.ts`)

## Contract paths added
- /registers/{register_key}/fields/{code}/logic

## Schema models added
- none

## Settings keys referenced
- regcols.section
- regcols.import_aliases
- regcols.default_value
- regcols.show_if
- regcols.logic
- regcols.prefill_from_last
- regcols.usage
- lists.status
- regcols.required_if_short
- regcols.default_from_short
- regcols.logic_edit
- regcols.logic_title
- regcols.saved
- regcols.logic_note
- regcols.required_if_field
- regcols.required_if_none
- regcols.show_if_op
- regcols.show_if_value
- regcols.show_if_values_hint
- regcols.default_from_field
- regcols.default_from_none

## Strings added (key names)
- en (11): required_if, logic, logic_edit, logic_title, logic_note, required_if_field, required_if_none, required_if_short, default_from_short, default_from_field, default_from_none
- ar (11): required_if, logic, logic_edit, logic_title, logic_note, required_if_field, required_if_none, required_if_short, default_from_short, default_from_field, default_from_none

## Tests added
- required-if and default-from of a column (0970) (`apps/api/test/register-columns.test.ts`)
- sets and validates the rules, admin only, and serves them to the form (`apps/api/test/register-columns.test.ts`)
- the database enforces required-if on create and edit, and fills the default on create (`apps/api/test/register-columns.test.ts`)
- clears both rules (`apps/api/test/register-columns.test.ts`)
- N-084 part 2: required-if and default-from (`apps/web/src/lib/formLogicRules.test.ts`)
- required-if holds only while its rule holds and the column is not hidden (`apps/web/src/lib/formLogicRules.test.ts`)
- the form check flags an empty conditionally required column and clears it once filled (`apps/web/src/lib/formLogicRules.test.ts`)
- default-from fills an empty column when the other changes, until the person types in it (`apps/web/src/lib/formLogicRules.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/0970_field_logic/migration.sql`
- `apps/api/src/registers/register-columns.controller.ts`
- `apps/api/src/registers/register-columns.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/registerColumns.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/registerForms.ts`
- `apps/web/src/lib/showIf.ts`
- `apps/web/src/mocks/handlers.registerColumns.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `contracts/openapi.yaml`
- `db/sql/0970_field_logic.sql`
Tests:
- `apps/api/test/register-columns.test.ts`
- `apps/web/src/lib/formLogicRules.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-n084-form-logic-required-default.md`
- `docs/reference/relations-map.md`
- `docs/spec/form-logic.md`
