# Optimistic locking generalised to every writer (C4-7, contract 0.15.10463)

- A `version` column on every write table of the lock domain (sites, external parties, task instances, snags, document
  slots, register records, warehouse items and movements, Daily Plans and rows), added only where it does not exist yet,
  with a bump trigger that raises the version on every update — but only when the writer did not already raise it, so no
  writer is ever double-bumped.
- One check every writer calls: `row_version_check(table, id, version)` — 412 `precondition_failed` with the current version
  when the caller read a stale copy. A PATCH/PUT sends the ETag it last read in If-Match; missing is 428, stale is 412 with
  the current version and the current record, and the 412 is audited (`version_conflict`).
- One conflict dialog for every edit screen: it shows both copies and keeps the draft — reload the current copy or merge by
  hand, never overwrite silently. One save hook (`useVersionedSave`) for every editor.
- Bulk writes and imports report the conflict per row (`bulk_version_check`) without touching a conflicting row; Connect
  writers (sync and import) pass the version and check it the same way.
