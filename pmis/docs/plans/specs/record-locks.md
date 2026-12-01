# Spec: locks on records of the catalogue kinds (FR-6 step 3, draft)

From the FR-6 spec (follows, tags, locks, activity). Stacked on the activity feed step (#1504). Built as a non-active draft: the Settings switch is off by default and nothing is refused until a System Admin turns it on.

## Decisions
- One mechanism for the catalogue kinds that have no lock: site, company, task, snag, document. Table `record_locks`, one open lock per record, lock and unlock kept in the row.
- Register records and warehouse items already have locks (register locks 0103, item locks 0565). They keep them and are not in this table.
- The kind `user` is not lockable here: sign-in and session bookkeeping update the row of a person. Adding it later is a separate decision.
- Who may lock or unlock: System Admin only, with a reason and step-up, audited. No new right or role is created.
- Enforcement: one guard trigger function on the writing table of each kind. While the switch is on and the record is locked, UPDATE and DELETE answer 403 `register_locked`. System Admins, system jobs (no signed-in actor) and seeding are exempt, like the register locks.
- Settings (Registers > Record locks): the switch and the kinds left out. Guarded: System Admin, reason, step-up, If-Match, audit.
- Activity feed: `include=locks` lists lock and unlock events.

## Not in this step
- Column locks for these kinds.
- Who may lock, beyond System Admin, and whether a lock should also block the System Admin: both are permission decisions for the owner.
- Locking `user`.

## Tests
- Database: off by default, lock and unlock, the guard refuses a locked record for a non-admin only while the switch is on, an excluded kind is not refused, a System Admin is not refused, audit rows, no app grant on the table.
- Web: the settings flow and the lock routes in the mock.

## Database-security test
`apps/api/test/record-lock-guard.test.ts` runs a real write (PATCH on a site) and checks: nothing is refused while the switch is off; a locked record is refused with `register_locked` for a non-admin only while the switch is on; another record, a System Admin, a system job and an excluded kind are not refused; only a System Admin can lock; a reason is required; one audit row per change; no grant on `record_locks` for the application role; `user` has no lock route. It must pass in CI before the switch is turned on.
