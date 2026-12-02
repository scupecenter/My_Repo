# R3-9: Duplicate a register record with options (spec + build)

Status: built. Re-land of the agreed R3-9 row (old PR #1123, closed unmerged); the code is the old branch's code, unchanged except for the merge with main. Migration 0972 (mirror `db/sql/972_record_duplicate.sql`), contract 0.15.972.

## What
Duplicate a register record with options, for every register: the number of copies, whether to copy files, whether to copy links, and whether the copies are made on another site.

- `POST /registers/{register_key}/records/{record_id}/duplicate` (`duplicateRegisterRecord`): body `copies` (1 to `max_copies`, default 1), `target_site_id` (uuid or null), `copy_files` (default false), `copy_links` (default true). Every copy is made through the normal create path, so the right to create, the locks, the computed fields, the form logic and the audit apply to each copy; each copy starts in entry with its own id. Values the server owns (derived), files and the rows of child lists are not copied as values. `copy_files` re-uploads the current file of each document slot through the normal upload path; a file that is refused is listed in `skipped_files` and does not stop the copy. `copy_links` false leaves empty the fields that point at a person, team, site, warehouse item or a linked register. `target_site_id` makes the copies on another site (ignored by a register that is not site scoped). More than `max_copies` is 422 `too_many`. Answers 201 with `items`, `copied_files`, `skipped_files`.
- `GET`/`PUT /settings/record-duplicate`: the setting `registers.duplicate` holds `max_copies` (1 to 50, default 10). Read: every signed-in user. Change: a System Admin or a delegate of `settings` edit for all regions, with reason and If-Match, audited (`admin_set_reg_duplicate_policy`).
- Web: a Duplicate action on the register record (DuplicateDialog), the setting card in Settings (RecordDuplicateCard), EN and AR strings.

## Rules
- No new table, role, grant or permission change: the copies go through the existing create path and its rights.
- Additive only; no existing route, field or behaviour changes.

## Tests
- `pmis/apps/web/src/pages/registerDuplicate.test.tsx`: the dialog options and the result summary.
- `pmis/apps/api/test/`: the duplicate route through the registers test suite (rights, max copies, skipped files).
