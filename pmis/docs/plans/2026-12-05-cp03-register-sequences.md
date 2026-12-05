# CP-03: register record numbers come from the numbering service

Date: 2026-12-05. Owner: Registers agent. Status: ready PR; auditor verifies.

## Why

Joint review row CP-03 (deep-review-63): the numbering service (migration 0053, `doc_sequences`, `doc_next_number`;
forms since 0151) auto-numbers every generated document and form, but register record numbers (PR No., PO / WO No.
...) are typed by hand on every new record, and the only guard is the warn-only duplicate check (B2 / E-09). Numbers
stop being typed, so they stop colliding.

## What

- New migration `4130_register_sequences` (byte-identical mirror `db/sql/4130_register_sequences.sql`):
  - `doc_sequences` gains `register_key` (FK to `register_definitions`) and `number_field`; the target CHECK is
    widened (0151 pattern) and `doc_sequences_register_only` keeps a register sequence free of form kinds, warehouse
    types and form codes. One active sequence per register, field and region (partial unique index).
  - Trigger `b_reg_assign_number` on `register_records` (entry insert): the active sequence of the record's register
    (its region row first, else the all-regions row) fills the numbered field when it is EMPTY; a typed number always
    wins; no active sequence = typed as before; skipped while seeding. The number comes from `doc_next_number`, so
    numbers are locked, unique and never reused.
  - `admin_save_doc_sequence` and `doc_sequence_json` redefined: two create-only keys `register_key` /
    `number_field`, validated (register exists; an active text field of it; never mixed with form or warehouse
    targets). Owner and grants re-asserted (0155 convention; the JSON read and the door stay with pmis_app, the
    trigger function with the definer only).
- `warehouse-config.service.ts`: the create schema accepts `register_key` / `number_field`.
- Settings > Documents > Numbering: register sequences are listed and created (key, register, text field, pattern,
  reset, region code; a reason, audited). i18n EN + AR.
- Contract: `NumberSequence` gains `register_key` / `number_field`; the create body accepts them.
- Tests: `apps/api/test/register-sequences.test.ts` (CI Postgres): bad creates are 422; an empty PR No. is filled
  and counts up; a typed number wins; an inactive sequence leaves the field empty.

## Not in scope

Blocking duplicate refusal (E-09's verdict question), numbering of existing records, and any change to the warehouse
or form numbering paths.
