# TA-8 layer 2: shared default conditional formatting rules per table (stacked on #1188)

Spec note for PR #1409, extracted from the diff against its base branch (`build/r3-40-cond-format-all`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: TA-8 layer 2: shared default conditional formatting rules per table (stacked on #1188)
- Base branch: `build/r3-40-cond-format-all`
- Size: 20 files changed, 493 insertions(+), 18 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1004_table_format_default.sql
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
- en (13): rule_hint, rule_hint_default, default_hint, default_set, default_remove, default_set_title, default_remove_title, default_set_note, default_remove_note, defaults_title, defaults_note, defaults_none, defaults_count
- ar (13): rule_hint, rule_hint_default, default_hint, default_set, default_remove, default_set_title, default_remove_title, default_set_note, default_remove_note, defaults_title, defaults_note, defaults_none, defaults_count

## Tests added
- the table_format default (1004): rules validated, saved with a reason and If-Match, audited, other sections keep their value (`apps/api/test/ui-features.test.ts`)
- shared default per table (TA-8 layer 2) (`apps/web/src/components/standardTableFormat.test.tsx`)
- applies the table default when the person has no rules, names it in the tooltip, and the person\ (`apps/web/src/components/standardTableFormat.test.tsx`)
- a person\ (`apps/web/src/components/standardTableFormat.test.tsx`)
- the Settings card lists the table default and removes it with a reason (`apps/web/src/components/standardTableFormat.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1004_table_format_default/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/LayoutPanel.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/TableFormatDefaults.tsx`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/components/useFormatRules.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/settings/DisplaySettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1004_table_format_default.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/standardTableFormat.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-table-format-default.md`
- `docs/specs/ta8-conditional-formatting-all-tables.md`
