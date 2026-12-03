# Registers widening by config

Status: spec, with the first build (migration 2780, below). Re-written in the terms of current main (it replaces the draft of #484). This branch is stacked on the spec PR #1838.

## Requirement
Registers widen through configuration in Settings, not through code: their columns, their widths and their fields. A new column or a wider field is a setting an administrator changes, with a reason, and not a migration per register.

## What main already provides
- Settings > Registers > Columns (`register_fields`): the columns of every register, built-in and custom, are managed here (see `docs/plans/2026-11-25-columns-and-direct-edit.md`, Settings and columns).
- Settings > Registers > Custom registers (`docs/ops/custom-registers.md`, migration 0592): a register with its own columns, without code and without a migration per register.
- Per-column flags set in the same screen (for example the "From latest" prefill flag, `docs/specs/b3-prefill-new-record.md`).

## Rules that apply
- No isolated feature: connect it to search, filters, saved views, audit, permissions, export, the data-reset plan and Settings.
- Anything configurable goes in Settings.
- Every screen follows the UI standards; a real-stack EN and AR walkthrough with screenshots is part of UI work.
- Additive migrations only. Hide, never delete. No new table without an entry in the data-reset plan.
- No new dependencies. No CHANGELOG.md edit; the changelog entry goes in a fragment in `docs/changelog-fragments`.
- Migration numbers are taken at build time: rescan every remote head and use a free number inside the range of the builder.

## Built (2780)
- The width of a column in the register list is a setting: `register_fields.list_width` (80 to 600 pixels, empty = 150), edited in Settings > Registers > Columns (column "List width", reason, If-Match, audit `register_field_width`), door `admin_reg_field_width_set` (System Admin or `fields.edit`), route `PUT /registers/{register_key}/fields/{code}/width`, contract 0.15.2780.
- The list uses it as the starting width; a width a person dragged on their own screen still wins. No record changes. No table, permission key, role or grant widening.
- Connections: Columns screen (EN/AR), register definition served to the form and list, audit, realApi and localSignIn route list, mocks, tests.

## Open details (still not built)
- Which registers and which fields still need code to widen. The Columns screen now sets the list width; it still cannot change a field type of an existing column.
- Where in Settings the remaining widening options sit.

## Source
Brief of 2026-11-27 listed as the "next PRs" of the gallery web PR (#364); draft spec in #484 (closed without merge).
