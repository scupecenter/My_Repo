# Registers widening by config (SUP-81)

Status: built (migration 5100, mirror `db/sql/5100_register_column_width.sql`, contract 0.15.5100). It replaces the spec-only text of #1838 and the closed draft #484.

## Requirement
Registers widen through configuration in Settings, not through code: their columns, their widths and their fields. A new column or a wider field is a setting an administrator changes, with a reason, and not a migration per register.

## What main already provided
- Settings > Registers > Columns (`register_fields`): add, rename, retype, hide, reorder, section, default value, "From latest" flag, import aliases, in list / filter / template / export.
- Settings > Registers > Custom registers (`docs/ops/custom-registers.md`, migration 0592): a register with its own columns, no code and no migration per register.

## The audit: what could still not be changed without code
The Columns screen could not change how wide a column starts in the register grid. The grid used one fixed width for every field column (150 px, then the auto-fit), so a long text column or a short code column needed a code change. Types, labels, sections, visibility and defaults were already settings. This change closes that gap.

## What was built
- `register_fields.width_px` (integer, empty = screen default, 60 to 600, database check). Display only: no record, value, template or export column is touched, and no template version is issued.
- Door `admin_reg_field_width_set(register, code, width_px, reason, version)`: System Admin or a delegate of `fields.edit` (the same door rule as the prefill flag), reason required, If-Match version guard (412), range check (422), one audit row `register_field_width` with the old and new column JSON. API: `PUT /registers/{register_key}/fields/{code}/width`.
- `RegisterField` (the register catalogue) and `RegisterColumn` (the admin screen) carry `width_px`.
- Settings > Registers > Columns: a Width column with an edit button per active column; the dialog takes a whole number 60 to 600 and a reason, "Use the screen default" clears it. EN and AR.
- Register grid: a set width is the starting width, kept against the auto-fit (`fixed` in the column definition) and widened `min`/`max` so the value is inside the allowed range. A person who resizes the column keeps their own width; the personal "reset" returns to the admin width.

## Rules applied
- Connected to: Settings (the one place), audit (reason and old/new), export and template (unchanged on purpose: width is display only), saved views and personal table preferences (a personal width wins), the register catalogue and the data-reset plan (no new table, so no reset entry; a reset keeps the column definition as it keeps the other column settings).
- Additive migration, nothing deleted. No new dependency. Changelog in a fragment.
- Tests: `apps/api/test/register-columns.test.ts` (door, 403, range, 412, audit, catalogue, display only, database check), `apps/web/src/pages/registerColumnWidth.test.tsx` (Settings flow, reason, validation, clear, 403), `apps/web/src/lib/tablePrefs.test.ts` (fixed width against the auto-fit, personal width wins). Not run in the build sandbox (no PostgreSQL or node_modules); they run in CI.

## Not changed (held, reported)
- Roles, permission keys, who may see a register or a column, and table access are not touched. "Widening" here is the width of a column only. Any change that would widen who can read or write a register stays a separate owner decision.
- Form field width (the span of a field inside the record form) is not built: the form is a single responsive layout with no stored widths, and adding one would be a second setting with no request behind it.

## Source
Brief of 2026-11-27 listed as the "next PRs" of the gallery web PR (#364); draft spec in #484 (closed without merge); spec-only #1838; tracker docs/plans/r9-spec-only-prs.md.
