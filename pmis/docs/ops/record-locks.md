# Record locks (migration 10020, L4-1)

A record lock is a **governance freeze**: a human decision that a record "is finished and must not
be touched", enforced by the database. It is not a concurrency lock (it does not protect an unlocked
record from two simultaneous edits — that is optimistic locking, a separate piece of work).

## Store: one store, extended (decision 20)

`entity_locks` (0565) holds every lock. There is no second `record_locks` table. The kinds are:

- Warehouse / Daily Plan (0565/0566, unchanged): `wh_item`, `wh_movement`, `daily_plan`, `daily_plan_row`
- Mirror (4819, unchanged, unwritable through this door): `register_record`
- Records (10020): `site`, `company`, `task`, `snag`, `document`
  — on `sites`, `external_parties`, `task_instances`, `snags`, `document_slots`
- PMO objects (10020, P4-1): `project`, `baseline`, `gate`, `benefit`, `contract`, `risk`

One open lock per target (`entity_locks_open_idx`). Lock and unlock are both kept in the row
(reason, who, when, unlock reason). Every lock appears in the unified `locks_open` view (4814
reads `entity_locks` generically) and is set through the one door `lock_set()` (10020 adds the new
kinds to its dispatch). The central list is `ent_lock_list()`; the API is `GET /entity-locks`
with `POST` / `DELETE /entity-locks/{kind}/{id}` (an optional `expires_at` ends a lock by itself).

## Who may lock (decision 21)

The administer right of the target's scope, never a single-person bottleneck:

| Kind | Right |
|---|---|
| site, task, snag, document | Administer on the Sites module in the target's region (`wf_actor_regions('sites', 'administer')`) |
| company | Administer on the Contractors module in every region (a company has no region) |
| project, baseline, gate, benefit, contract, risk | System Admin only **until the PMO objects land** — their tables and regions do not exist on main yet, so no scope can be resolved. The scope-admin mapping activates with the object tables. |
| wh_item, wh_movement, daily_plan, daily_plan_row, register_record | Unchanged (0565/0566/4819) |

`locks.records.who_may_lock` narrows the record and PMO kinds to System Admin only
(`sysadmin_only`); it never widens the Warehouse / Daily Plan / register doors. **Only a System
Admin unlocks a lock placed by someone else** (`ent_lock_set_ex`). System Admins stay exempt from
the guard. A reason of 3+ characters, a step-up and an audit row (`entity_lock` / `entity_unlock`,
before/after) are required for every lock and unlock.

## The master switch and the settings (Settings > Registers > Record locks)

`locks.records` (guarded key, changed only through `admin_save_record_locks` — System Admin,
reason, step-up, If-Match, audit `record_locks_settings_update`):

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `false` | While off, no write is ever refused whatever locks exist, and no new lock may be placed. |
| `excluded_kinds` | `[]` | Kinds the switch never applies to (max 20, no repeats). |
| `default_expiry_days` | `null` | Every new lock ends after this many days; `null` means no expiry (a lock without expiry needs no extra confirmation today — see the open point below). |
| `stale_review_days` | `90` | Locks older than this are flagged `stale` in `ent_lock_list()` for review. |
| `notify_followers` | `true` | Lock/unlock notifies the record's followers and assignee in-app (decision 24). The emission itself is L4-3; this switch is read there. |
| `who_may_lock` | `scope_admin` | `scope_admin` or `sysadmin_only` (above). |

## Expiry and stale locks (m-4)

- A lock may carry `expires_at` (API `expires_at`, or the settings default). An expired lock counts
  as unlocked everywhere: checks, lists and the open-lock index (locking over an expired row closes
  it as `expired` first).
- `record_lock_sweep_expired()` closes every expired open lock with one audit row each
  (`entity_lock_expired`). It is meant for the daily jobs; expiry is also enforced lazily, so a
  missed run never leaves a dead freeze.
- Stale locks are flagged, never silently dropped. A stale lock is reviewed in the central open-locks
  list (L4-2, m-5) and unlocked by a System Admin with a reason.

## The full freeze (decision 25) — write-path inventory (m-6)

Locked means **no edits, no workflow move, no comment, no attachment, no link, no follow, no
sub-record creation under a locked record**. Reads are always allowed. The only writable action on
a locked record is unlock by an authorised person. Enforcement is `record_lock_guard()`, a BEFORE
trigger on every table that writes to a locked record:

| Table | Guarded writes | How |
|---|---|---|
| `sites`, `external_parties`, `task_instances`, `snags`, `document_slots` | UPDATE, DELETE | `record_lock_check()` on the row |
| `task_instances`, `snags`, `document_slots` | INSERT | Sub-create under a locked site (and under a locked task for a document slot) is refused |
| `comments` | INSERT, UPDATE, DELETE | Comment on a locked task or a locked site |
| `document_files` | INSERT, UPDATE, DELETE | File on a locked document slot |
| `snag_photos` | INSERT, UPDATE, DELETE | Photo on a locked snag |
| `watches` | INSERT | Following a locked site (unfollowing is always allowed) |

Not guarded, by design: record links do not exist on main yet (the entity layer is not built), so
there is no link writer to guard — when links land, their writer must call `record_lock_check()`.
Register records keep their own lock (`reg_lock_check`, 0103); the register columns keep theirs.
A refused write answers 403 `register_locked` with who locked it, when and why, and the refusal is
audited (`entity_lock_refused`, one row per refusal). System tasks (no signed-in actor) and seeding
are exempt, as in 0565.

## Excluded: the user kind (m-15, recorded decision)

Users cannot be locked. Sign-in writes the person row (session, last sign-in), so a locked user
could not sign in. `ent_lock_require` refuses kind `user` with `not_lockable`. Do not reopen this
without a sign-in design that never writes the person row on login.

## PMO hooks (P4-1, P4-2, P4-3)

- The six PMO kinds lock in this store today (System Admin only, above) and appear in `locks_open`.
- Baseline auto-freeze on approval (P4-2) and gate-decision lock (P4-3) are built in L4-2 against the
  baseline-approval and gate-object specs; they activate when those objects land. Their triggers are
  `record_lock_check('baseline', …)` / `record_lock_check('gate', …)` — no new store, no new door.

## Activation

1. Merge with the switch OFF (the shipped default). Run the guard tests (`record-lock-guard.test.ts`,
   db-security case C14) in CI first — the switch must never be turned on before they pass.
2. Review the open locks (none can exist yet: the kinds are new).
3. A System Admin turns the switch on in Settings > Registers > Record locks with a reason.
4. The daily jobs call `record_lock_sweep_expired()`; stale locks are reviewed on the central list.

## Open points (recorded, not deferred silently)

- A lock without expiry needs no extra confirmation today (`default_expiry_days` is null by
  default). If never-expiring locks become a problem, make an explicit confirmation mandatory for
  them in the settings door.
- Per-region administer for the record kinds is evaluated through `wf_actor_regions('sites', …)`;
  if a finer Sites-module split lands, the `record_lock_scope_ok` mapping is the one place to change.
