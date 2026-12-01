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
- Column locks are step 3b below (migration 1117).
- Who may lock, beyond System Admin, and whether a lock should also block the System Admin: both are permission decisions for the owner.
- Locking `user`.

## Tests
- Database: off by default, lock and unlock, the guard refuses a locked record for a non-admin only while the switch is on, an excluded kind is not refused, a System Admin is not refused, audit rows, no app grant on the table.
- Web: the settings flow and the lock routes in the mock.

## Database-security test
`apps/api/test/record-lock-guard.test.ts` runs a real write (PATCH on a site) and checks: nothing is refused while the switch is off; a locked record is refused with `register_locked` for a non-admin only while the switch is on; another record, a System Admin, a system job and an excluded kind are not refused; only a System Admin can lock; a reason is required; one audit row per change; no grant on `record_locks` for the application role; `user` has no lock route. It must pass in CI before the switch is turned on.

## Column locks (migration 1117, contract 0.15.1117)
- Same switch (`locks.records`, off by default) and the same excluded kinds. Nothing is refused until a System Admin turns the switch on.
- A System Admin locks one column of a kind for ALL records of that kind (table `record_column_locks`, function `record_column_lock_set`: System Admin only, reason, step-up, audit `record_column_lock` / `record_column_unlock`). The column must be a real column of the kind's table; `id`, `created_at`, `updated_at` and `version` cannot be locked.
- `record_lock_guard()` also refuses an UPDATE that changes a locked column (OLD and NEW compared as JSON), with 403 `register_locked` and the column name. Other columns of the same row stay writable. System Admins, system jobs and excluded kinds are not refused.
- No new right, role or grant: no direct grant on `record_column_locks`, execute only on the new definer functions.
- Settings > Registers > Record locks has the list and the lock/unlock dialog. Routes: `GET/PUT /settings/record-locks/columns`.
- Not in this step: locking a column per record (the record lock covers the whole record), locking JSON keys inside `custom`, `user`.
- Tests: database test cases in `apps/api/test/record-lock-guard.test.ts`; web mock flow in `settingsScreens.test.tsx`. Unrun locally (no PostgreSQL); CI is the first run.

## Review hardening (1116 and 1117)
- `pmis_app` has no right at all on `record_locks` and `record_column_locks` (REVOKE in the migrations and in `app_grants.sql`); both tables are in the closed-table lists of the grants/RLS inventory (RL-INV-01/02).
- The setting `locks.records` is a guarded key: insert, update and delete go only through `admin_save_record_locks` (`settings_guarded_keys` triggers).
- `record_lock_state` and `record_lock_events` answer only for a record the caller can read, checked inside the function by the definer-only helper `record_lock_can_read` (the caller's region scope on the record's region, the same rule as the row-level policies); otherwise unlocked or empty. `record_column_locks_json` answers only a System Admin. The API still checks the record as the caller first.
