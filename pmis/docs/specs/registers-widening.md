# Registers widening by config

Status: spec + build. Re-written in the terms of current main (it replaces the draft of #484). Built by the build PR (migration 3816, contract 0.15.3816): the default display width of a register column is a setting of Settings > Registers > Columns; the type change of a column with values (the door of 0095 with its conversion preview) is offered by the edit dialog of the same screen.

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

## Open details (answered by the build)
- Width: register columns had no width setting (values are unbounded; table widths were per-user saved views only). The build adds `display_width` (px) per column, set in Settings > Registers > Columns, used by the register table as the default width; a saved view still overrides it.
- Field type: the Columns screen already changes the type of a column with values through the edit dialog (the door of 0095 converts cleanly or refuses with the failing values). The inline type cell of the list stays the fast path for columns without values.
- Where in Settings: every widening option sits in Settings > Registers > Columns.

## Source
Brief of 2026-11-27 listed as the "next PRs" of the gallery web PR (#364); draft spec in #484 (closed without merge).
