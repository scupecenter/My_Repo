# Registers widening by config

Status: spec. Re-written in the terms of current main (it replaces the draft of #484). Docs only, nothing is built by this PR.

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

## Open details
- Which registers and which fields still need code to widen, and which of them the Columns screen cannot yet change (width and field type).
- Where in Settings the remaining widening options sit.

## Source
Brief of 2026-11-27 listed as the "next PRs" of the gallery web PR (#364); draft spec in #484 (closed without merge).

## Numbering (recovered from #484)
- The registers migration range 0430-0449 belongs to the registers owner; a migration in this work must not use it.
- The range 0470-0489 is reserved for this work (assigned 2026-11-27 19:09); take the next free number inside it at build time and re-check live before merge, per the migration rule above.
