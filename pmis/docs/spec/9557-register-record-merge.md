# E6: merge a duplicate register record into the record that stays (0.15.9557, migration 9557)

The register-record half of plan E6 ("merge duplicate companies, sites and records with links moved"). Companies and sites merge through their own doors; this is the records half.

## What it does

Two live records of one register (entered twice, or a record and its re-entry) become one. Nothing is deleted and nothing is widened.

- **Preview** (`GET /registers/{key}/records/{id}/merge-preview?duplicate=<row>`): read only. The counts of what a merge would move (the inbound declared links of `register_links`, per register and field; the comments; the `triage_duplicate_of` pointers) and the conflicts that make the merge refuse (`same_record`, `different_register`, `voided`, `keep_already_merged`, `duplicate_already_merged`, `duplicate_not_in_region`).
- **Merge** (`POST /registers/{key}/records/{id}/merge`, `If-Match` the record's version): who may is exactly the triage rule (the register's Matrix L2 holders of the record's region, or a System Admin when the row has no holder). A reason and step-up are required. In one transaction the inbound declared links, the comments and the triage pointers move to the record that stays, and the duplicate is voided (`merged_into_entity_id`, `merged_at`, `merged_by`), never deleted; its fields, approvals, steps and labels stay on it as its own history. Audited as `register_record_merge` with before and after on both records; the merge is noted on the surviving record's comment thread and the duplicate's creator is notified (`register_record_merged`).
- **Undo** (`POST /registers/{key}/merges/{merge_id}/undo`, a reason and step-up; the same holders): while the merge stands, the duplicate is first returned to its kept state (a link field of a record in entry checks its target is live), then the moved links, comments and triage pointers go back (only where they still point at the record that stayed), and the merge is marked undone. Audited as `register_record_merge_undo`.
- **Log** (`GET /registers/{key}/merges`): who merged which duplicate into which record, and when.

## Screens

The record drawer shows "Merge a duplicate" while the caller holds L2 of the register's row (`allowed_actions` gains `merge`), with a dialog that picks the duplicate, previews what moves (and shows the first conflict), and asks the reason. While a merge stands on the open record, "Undo the merge" (`merge_undo`) asks a reason and reverses it. A merged duplicate shows a merged-into line.

## Database

- New columns on `register_records`: `merged_into_entity_id`, `merged_at`, `merged_by` (no FK; `entity_id` is not unique).
- New table `register_record_merges` (one row per merge: parties, actor, reason, the duplicate's kept state, the moved-row list for the undo, the undo stamp). Definer-only: `REVOKE ALL ... FROM sham_app, pmis_app` in `db/sql/app_grants.sql`; classified KEEP in `docs/ops/data-reset.md`.
- Doors `reg_record_merge_preview` / `reg_record_merge` / `reg_record_merge_undo` / `reg_record_merge_log` (owner `pmis_definer`, EXECUTE to `pmis_app`, `REVOKE ... FROM PUBLIC`). The holder decision, the version check, the region read of both records and the audit are in the database; the API passes the step-up fact like a triage decision.
- `NotificationKind` gains `register_record_merged` and `register_record_merge_undone`; `RegisterRecordStep.action` gains `merged_duplicate`; the mail kind catalogue carries both kinds.

No permission, role or grant change beyond the one new definer-only table.
