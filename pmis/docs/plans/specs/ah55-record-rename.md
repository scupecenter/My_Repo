# Record rename (AH-55)

Status: built. Contract: 0.15.8003. Migration: 8003 (`8003_record_rename`, mirror `db/sql/8003_record_rename.sql`).

## What it is

Renaming a record — changing its record code — is now an explicit action, not a side effect of the
generic edit. The record drawer shows a Rename button (when the record allows it), asking for the new
code and a reason. The server renames through one database function, `reg_rename_record`, which
decides and audits; the API requires step-up, as for void and lock.

## Rules (the database decides)

- Only a record in `entry` can be renamed. An approved record is corrected by a new version, as with
  any edit.
- The register must define an active `record_code` field. `reg_clean_data` refuses unknown fields, so
  a code written on a register without the field would be dropped by the next edit; the rename refuses
  instead. Today only the Quality register defines `record_code`.
- The caller needs the `edit` grant for the record's region.
- A reason is required; the new code must be non-empty and must differ from the current one.
- The new code must not already be held by another non-voided record of the same register (the same
  check the Quality register already applies on save, generalised to every register).
- The version bumps by one; the audit log carries `register_record_rename` with before/after snapshots.

## Propagation to links

None is stored. The Related panel reads the code live from the record
(`entity-related.service.ts`: the title is `record_code`, the href is by `entity_id`), so a rename
shows in every link title at once.

The stored `linked_record_code` column on `quality_inspections` (0001_init) is dead — nothing reads
it anywhere in the code — and `quality_inspections` itself is dropped by U-18 (#2140, migration
3991). It is left alone and dies with that table; no sync is added for a dead column on a dying
table. (The audit first placed the column on `register_links`; that was wrong — it is on
`quality_inspections`.)

## API

`POST /registers/{key}/records/{id}/rename` (If-Match = record version; body `{ new_code, reason }`;
step-up required). The record's `allowed_actions` gains `rename` when the record is in `entry` and
the caller may edit it; a locked record hides it from everyone but a System Admin, as with `edit`.

## Web

The record drawer shows Rename next to Void (testid `reg-rename`); the dialog (`rename-dialog`)
prefills the current code and asks for the new code and the reason. EN and AR strings under
`registers.rename*`.

## Tests

`registers.test.ts` (Record rename, AH-55): rename succeeds and bumps the version, the audit row
carries before/after codes, the Related panel of the site shows the new code; a duplicate code, the
same code and a missing reason are refused (422); a rename without step-up is refused (401); a rename
of an approved record is refused (409).

## Every register (migration 8004, follow-up)

8003 refused a register without an active `record_code` field, and only Quality had one. 8004 adds one optional
text column `record_code` ("Record code" / "رمز السجل") to every register that lacks it, in a section 'Record'
(`register_sections`, last), and a trigger on `register_definitions` adds it to every register created later,
custom registers included.

- Defaults: optional, not in the list, in the filter and export, not in the import template (no issued template
  changes its header), sort order 9000.
- Settings: it is an ordinary register column. Settings > Registers > Columns renames the label, hides it (a hidden
  column turns the rename off for that register), moves it, or puts it in the list, filter, export or template.
- Existing records are untouched: no key is written until a record is renamed. Quality keeps its own required column.
- Links: unchanged. The Related panel reads the code live from the record (code, then title, then id).
- No new table, endpoint, permission key or grant. The trigger function is owned by `pmis_definer`.
- Tests: `registers.test.ts`: a Procurement record (no code before) is renamed, a duplicate in the register is
  refused, every register has the active column, a register created later gets it, a hidden column refuses the rename.
