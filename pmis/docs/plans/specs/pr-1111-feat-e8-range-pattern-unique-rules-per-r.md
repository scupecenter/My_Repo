# feat: E8 range, pattern, unique rules per register column (0971)

Spec note for PR #1111, extracted from the diff against its base branch (`feat/form-logic-required-default`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: E8 range, pattern, unique rules per register column (0971)
- Base branch: `feat/form-logic-required-default`
- Size: 26 files changed, 680 insertions(+), 36 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0971_field_rules.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PUT /:key/fields/:code/rules (`apps/api/src/registers/register-columns.controller.ts`)

## Contract paths added
- /registers/{register_key}/fields/{code}/rules

## Schema models added
- none

## Settings keys referenced
- regcols.section
- regcols.import_aliases
- regcols.default_value
- regcols.prefill_from_last
- regcols.show_if
- regcols.logic
- regcols.usage
- lists.status
- regcols.prefill_on
- regcols.prefill_edit
- regcols.rules_unique_short
- regcols.rules_edit
- regcols.rules_title
- regcols.saved
- regcols.rules_note
- regcols.rules_min
- regcols.rules_max
- regcols.rules_pattern
- regcols.rules_pattern_hint
- regcols.rules_unique

## Strings added (key names)
- en (12): out_of_range, pattern, not_unique, rules_edit, rules_title, rules_note, rules_min, rules_max, rules_pattern, rules_pattern_hint, rules_unique, rules_unique_short
- ar (12): out_of_range, pattern, not_unique, rules_edit, rules_title, rules_note, rules_min, rules_max, rules_pattern, rules_pattern_hint, rules_unique, rules_unique_short

## Tests added
- field rules: range, pattern, unique (0971) (`apps/api/test/register-columns.test.ts`)
- sets and validates the rules, admin only, and serves them to the form (`apps/api/test/register-columns.test.ts`)
- the database enforces the rules on create and edit (`apps/api/test/register-columns.test.ts`)
- unique refuses a second record with the same value and the list filters by a column (`apps/api/test/register-columns.test.ts`)
- clears the rules (`apps/api/test/register-columns.test.ts`)
- E8 field rules (`apps/web/src/lib/fieldRules.test.ts`)
- range and pattern, only for a present value (`apps/web/src/lib/fieldRules.test.ts`)
- the form check carries the rules of the column (`apps/web/src/lib/fieldRules.test.ts`)

## Files
Code:
- `CHANGELOG.md`
- `HANDOVER.md`
- `apps/api/prisma/migrations/0971_field_rules/migration.sql`
- `apps/api/src/registers/register-columns.controller.ts`
- `apps/api/src/registers/register-columns.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/fieldUnique.ts`
- `apps/web/src/api/registerColumns.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/fieldRules.ts`
- `apps/web/src/lib/registerForms.ts`
- `apps/web/src/mocks/handlers.registerColumns.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `contracts/openapi.yaml`
- `db/sql/0971_field_rules.sql`
Tests:
- `apps/api/test/register-columns.test.ts`
- `apps/web/src/lib/fieldRules.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-e8-column-rules.md`
- `docs/customer/registers.md`
- `docs/reference/relations-map.md`
- `docs/spec/form-logic.md`
