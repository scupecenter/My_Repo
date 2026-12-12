# Record locks — operations

The record lock is a governance freeze: a human decision that a record is finished and must not be touched. It is enforced
in the database, never only in the interface, so no API call or import can go around it. System Admins are exempt from the
guard; system tasks (no signed-in actor) and seeding are exempt too. Every lock, unlock, exception and settings change is
audited with before/after and a reason.

## Stores

- `entity_locks` / `entity_column_locks` (0565): Warehouse items and movements, Daily Plans and rows.
- `record_locks` (L4-1): the five record kinds — site, company, task, snag, document.
- `register_record_locks` / `register_column_locks` (0103): register records and columns.
- `locks_open` (4814): the one read model over the four stores. `lock_set()` is the one door.
- `lock_exceptions` (10460, C4-4): per-person/per-role exceptions to a lock (see below).

## Exceptions (C4-4, contract 0.15.10460)

An exception lets one person or one role edit the listed fields of a locked record. An empty field list means every field.
Managing an exception needs the same right as locking the target, a reason of 3 characters or more, and a step-up; every
add, removal and write under an exception is audited (`lock_exception`, `lock_exception_revoke`, `lock_exception_write`).

Rules that never bend:

- An exception NEVER covers a delete, and NEVER covers unlocking.
- An exception applies only when enabled for the kind (`lock_exception_settings`, off by default, System Admin only).
- A field exception covers a write only when every written field is listed; a whole-record write needs an all-fields exception.
- The guard hook is `lock_exception_check(kind, id, fields, is_delete)`. The Warehouse writers call it; the record guard of
  L4-1 calls it with the same line.

## Copy behaviour (C4-4, decided — do not reopen without a design)

A copy of a locked record is UNLOCKED — the Notion rule. No lock row, no column lock and no exception is ever copied: lock
rows are keyed by target id and a copy gets a new id. The copy dialog shows "The copy will be unlocked"; the original
keeps its lock. The single source of truth is `copy_lock_state(kind, source_id)`; a copy writer calls
`lock_copy_assert(kind, source_id, new_id)` after creating the copy, which fails loudly if a lock row ever attaches to it.
