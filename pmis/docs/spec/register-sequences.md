# Spec: Register record number sequences (CP-03)

Migration 4130 (`db/sql/4130_register_sequences.sql`, mirror
`apps/api/prisma/migrations/4130_register_sequences/migration.sql`). Row CP-03 of the joint review (2026-12-05):
the numbering service (Q106, `doc_sequences` / `doc_next_number`) numbered warehouse documents and forms only; register
record numbers were typed by hand and collided (the warn-only duplicate check of B2 / E-09 stays as is).

## Sequence

`doc_sequences` gains `register_key` (a register that exists) and `number_field` (one of its active text fields). A
register sequence numbers a register field only: `form_kind`, `record_type` and `form_code` stay NULL (the
`doc_sequences_register_only` CHECK). The target CHECK of 052/0151 is widened the same way 0151 widened it for
`form_code`. One active sequence per register, field and region (`doc_sequences_one_active_register`, NULL region =
all regions). `region_id` is optional; a region row numbers only the records of its region.

## Filling

Trigger `b_reg_assign_number` (BEFORE INSERT on `register_records`, function `reg_assign_number()`, definer-owned,
0155 convention): while seeding nothing happens. The region row of the record's region wins, else the row without a
region. Only an EMPTY field is filled (`btrim` of the stored text); a typed number always wins. The number comes from
`doc_next_number` (target kind `register_record`, target the record id), so the counter row is locked, two records
never get the same number, issued numbers are recorded in `doc_number_issues`, and numbers are never reused. A
register without an active sequence is untouched: numbers are typed as before (the opt-out).

## Administration

The admin door `admin_save_doc_sequence` gains two create-only patch keys, `register_key` and `number_field`
(validated: the register exists, the field is an active text field of it, not mixed with a form kind or warehouse
type). Everything else is unchanged: System Admin or a delegate of settings.edit for all regions, a reason, audited
with before and after, next_value only up, version check on edit. `doc_sequence_json` answers the two new fields;
the contract's `NumberSequence` gains them, and the create body of `POST /number-sequences` accepts them.

## Settings page

Settings > Documents > Numbering lists register sequences (the For column shows the register and its field) and the
System Admin can create one: key, register (from the register list), number field (the register's text fields),
pattern, reset and optional region code, with a reason. Edit of pattern, reset, next value, region code and the
active flag is the existing panel, unchanged.
