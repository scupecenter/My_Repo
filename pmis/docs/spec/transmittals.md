# Document Transmittals (item 2 of the 2026-12-02 gap study)

Status: built on the register framework, default OFF. Migration 2350 (scan of main and every open PR head: no 2350 to 2399 in use).

## Why
A telecom delivery project sends and receives documents formally (contractor, operator, consultant). Today there is no numbered, status-tracked record of those exchanges with a tracked reply.

## Design (reuse only)
- A register `transmittals` of the register framework (0019): records, the two approval levels, steps, audit, views, templates, Matrix row and data reset all come from the framework. Same recipe as GR-4 (1137).
- Fields: `transmittal_no`, `subject`, `direction`, `party_kind`, `contractor_record_id`, `party_name`, `sent_date`, `status`, `reply_required`, `reply_due_date`, `reply_date`, `reply_ref`, `reply_summary`, links `issue_record_id`, `deliverable_record_id`, `as_built_record_id`, `remark`. Sections: Transmittal, Party, Reply, Links, Remark.
- Statuses (list `TransmittalStatus`): Sent, Received, Approved, Rejected. Approval of the transmittal record itself uses the register's levels (FR-7 phases extend those levels for every register, so this register follows them).
- Number: field `transmittal_no`, an auto-number column (GR-15, migration 0955): `TR-<year>-0001`, restarting each year, generated once on creation, never typed, never changed. An admin can change the prefix, padding, yearly restart and start in Settings > Register columns. The register itself stays off until an admin switches it on.
- Links to sites: the register is site-scoped. Links to records: declared `register_links` (enforce off). Files: through `file_sources` (FR-4). Migration 2351 adds the source `register_record_file` (owner kind `register_record`), so `files_of('register_record', id)` and `GET /files?kind=register_record&id=` list the files of a transmittal. Files are still uploaded as before (a document slot of the record); nothing moves.
- Reply tracking: dates and reference on the record, and `reply_due_date` as a date field the admin can add to the expiry radar (Settings > Alerts > Expiry radar) once the register is enabled. No radar entry is seeded: the radar accepts only enabled registers.

## Switch
Settings > Registers > "Document Transmittals" enable switch. Off = hidden, nothing deleted.

## Excluded
Automatic status changes, automatic reply reminders beyond the radar entry, a separate document store (files follow FR-4, 2351), any new table.

## Tests
`apps/api/test/transmittals.test.ts` (CI only: no local DB), matrix, nav-layout and navLayout lists updated.
