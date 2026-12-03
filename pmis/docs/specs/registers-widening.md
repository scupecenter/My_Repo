# Registers widening by config

Status: built (2026-12-03, migration 3071). Re-written in the terms of current main (it replaces the draft of #484 and the spec-only #1838).

## Requirement
Registers widen through configuration in Settings, not through code: their columns, their widths and their fields. A new column or a wider field is a setting an administrator changes, with a reason, and not a migration per register.

## What main already provides
- Settings > Registers > Columns (`register_fields`): the columns of every register, built-in and custom, are managed here (see `docs/plans/2026-11-25-columns-and-direct-edit.md`, Settings and columns).
- Settings > Registers > Custom registers (`docs/ops/custom-registers.md`, migration 0592): a register with its own columns, without code and without a migration per register.
- Per-column flags set in the same screen (for example the "From latest" prefill flag, `docs/specs/b3-prefill-new-record.md`).

## What this change adds: the width of a column
- Before: every list column opened at 150 px; only a person could change it by dragging, and that stays in their browser.
- Now: `register_fields.list_width` (integer pixels, 70 to 320, null = 150). Settings > Register columns has a Width column with an edit button on each list column. The register list opens the column at that width. A person's own dragged width still wins.
- Door: `PUT /registers/{register_key}/fields/{code}/list-width`, System Admin or a delegate of `fields.edit`, a reason, If-Match on the column version, one audit row `register_field_width`. The same door clears the width (null). `list_width` is served on the column list and on `GET /registers`.
- Least privilege: no table, no permission key, no role, no RLS policy. One additive column with a range check and one function (owner pmis_definer, EXECUTE to pmis_app) in the pattern of `admin_reg_field_prefill_set` (0776). No record, filter, export, template or import reads the width.
- Data reset plan: no new table, nothing to add.

## Rules that apply
- No isolated feature: the width is part of the column row, so it follows the column into the audit log and the register definition.
- Anything configurable goes in Settings.
- Every screen follows the UI standards; EN and AR labels are in the i18n files.
- Additive migrations only. Hide, never delete.
- No new dependencies. No CHANGELOG.md edit; the changelog entry is a fragment in `docs/changelog-fragments`.

## Not in this change
- The type of an existing column: changing it already goes through the conversion flow of the Columns screen (`confirm_conversion`, with the count of records that would change). It is not widened here.
- A per-role width.

## Source
Brief of 2026-11-27 listed as the "next PRs" of the gallery web PR (#364); draft spec in #484 (closed without merge) and #1838 (spec only).
