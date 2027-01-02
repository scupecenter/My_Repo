# Optimistic locking — operations (C4-7, 0.15.10463)

The governance lock freezes a record. This stops two writers of an UNLOCKED record from silently overwriting each other
(the lost update). It is the real fix for concurrent edits; the lock alone never was.

## The rule (every writer, no exception)

A PATCH/PUT sends the ETag it last read in If-Match. Missing is 428 `precondition_required`, stale is 412
`precondition_failed` with the current version and the current record. A 412 is audited (`version_conflict`, actor, wanted
and current version). The version moves on every write — the `row_version_bump` trigger raises it when the writer did not
already raise it, so a stale write can never land silently. The conflict dialog shows both copies and keeps the draft.

## Where it is enforced today

- Sites, register records and warehouse items already carried a version and an If-Match check on main; the trigger now
  guarantees the version moves on every write there too.
- The five record tables (external parties, task instances, snags, document slots) and the Daily Plan and movement tables
  gain the column and the trigger here; their writers adopt the check through the one helper below.
- The API helper is `checkRowVersion` / `requireRowVersion` in `apps/api/src/common/row-version.ts`; the database door is
  `row_version_check(table, id, version)`; the bulk door is `bulk_version_check(table, rows)`; the web hook is
  `useVersionedSave` and the dialog is `VersionConflictDialog`.
- Connect writers (sync and import) pass the version and check it the same way; an import reports the conflicting rows and
  writes only the clean ones.

## Writer inventory (adoption checklist)

| Writer | Status |
|---|---|
| Sites PATCH / admin-edit | Enforced on main (If-Match + ETag); trigger added here |
| Register records (`reg_save_record` family) | Version checked on main; trigger added here |
| Warehouse items / movements | Version checked on main (`p_version`); trigger added here |
| Companies, tasks, snags, documents (the five record kinds) | Column + trigger here; writers adopt `requireRowVersion` |
| Daily Plans and rows | Column + trigger here; writers adopt `requireRowVersion` |
| Bulk writes and imports | `bulk_version_check` per row; conflicting rows reported, never written |
| Connect sync and import | Same bulk door; version passed and checked |
| Mobile writers | Same If-Match rule as the web writers |

## What it is not

Optimistic locking is not the governance lock: it coordinates concurrent edits, it does not freeze a record, and a locked
record is still refused with 403 `register_locked` no matter how fresh the version is.
