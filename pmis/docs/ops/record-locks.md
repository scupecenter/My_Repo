# Record locks

The record lock of a site, a company, a task, a snag or a document (migration 10200, items #1507/#1510). One store, one list: the
record locks live in the `entity_locks` store of L4-1, next to the Warehouse and Daily Plan locks, and the central list shows them all.

## What a lock does (D6, full freeze)

A locked record is read-only: no edits, no workflow transitions, no new comments, attachments, links or follows on it, and no
sub-record creation under a locked parent. Existing sub-records are not cascade-locked. Reads are always allowed. The only writable
action is the unlock, by a person allowed to unlock. A System Admin is exempt from the guard: the exemption is the break-glass.

## Who may lock and unlock (D2)

A scope admin locks and unlocks the records of their own scope; only a System Admin may unlock a lock placed by someone else. The
setting `who_may_lock` records this. The lock button shows for a System Admin or anyone holding an administer grant; the database is
the authority on the exact scope-admin right and answers 403 otherwise. The lock badge shows for everyone: a lock must be seen.

## The screens

- The site header, the company page, the task drawer, each snag and each document row carry the lock button (lock, unlock, badge).
  The button for a document locks the document slot (`slot_id`).
- The central open-locks list is Settings > Registers > Locks (System Admin). It lists every open lock with its kind, target, reason,
  who locked it and when, filterable by kind. A site row links to the site, a company row to the company; a task, a snag or a document
  row has no link yet, because the list output carries no parent id for those kinds.
- An edit that opens on a locked record shows the lock banner (who locked it, when, why). The save re-checks the lock; a refused save
  (403 `register_locked`) refetches the lock state so the banner shows, and the edit keeps its draft — the draft is cleared only on a
  successful save. The task drawer and the site admin edit both do this; the shared `RecordLockBanner` hook is ready for the other
  edit screens.

## Break-glass (م-9)

A person who cannot unlock a record asks a System Admin instead: the unlock request (`POST /entity-locks/unlock-requests`, any
signed-in user, a reason of 3 to 2000 characters, one open request per record). A System Admin approves or denies it in the central
list (`POST /entity-locks/unlock-requests/{id}/decide`, step-up). An approval unlocks through `ent_lock_set`, the single lock writer.
The request and the decision are audited as `entity_lock_unlock_request`. The request itself needs no step-up: it changes nothing;
the decision does.

## Events

Lock, unlock and unlock-request events are written to the audit log (`entity_lock`, `entity_unlock`, `entity_lock_unlock_request`)
and surface in the central open-locks list. The lock-event timeline on each record is L4-3.

## Rejected writes

A refused write is answered 403 `register_locked` with the lock's reason. No separate audit row is written for the refusal itself:
the refusal happens inside the writer's transaction, and an audit row written there would roll back with it. The lock, the unlock
and the unlock request are the audited events.

## Data reset

The unlock-request table `entity_lock_unlock_requests` is classified KEEP: a pending request on a removed target is ignored by the
screen.
