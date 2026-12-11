# Record lock management — operations

The management of locks: bulk lock/unlock, statistics, stale review and export
(contract 0.15.10442, migration 10442). It builds on the record locks (`entity_locks`, 0565),
the column locks (10440) and the lifecycle settings (10441).

## Stores

- `lock_settings` key `locks.bulk.max_records` (default 100): the most records in one bulk
  action. `stale_review_days` is NOT stored here — it is read from C4-2's key
  `locks.records.lifecycle` (then a scalar key, then 90 days): one setting, one owner.

## Rules that never bend

- A bulk action is atomic: `lock_bulk_set` validates every record first (the same right as
  locking the target, via `ent_lock_require`, plus the transition validity) and applies
  nothing when any record fails; the refusal carries the per-record report
  (`already_locked`, `not_locked`, `door_refused`, `duplicate`). One audit row per record,
  linked by the same `bulk_action_id` in the after JSON, with the same audit actions as a
  single lock (`entity_lock` / `entity_unlock`).
- A bulk action never bypasses a lock expiry: it locks and unlocks only; the lifecycle tick
  still expires due locks, and a bulk lock on an already-locked record is refused.
- The five kinds refuse in the door until L4-1 extends it: a bulk action on them is rejected
  with the per-record report (fail-closed).
- The stale alert (`lock_stale_alert_tick`, wired into the hourly policy step) is idempotent:
  a run with no stale locks writes nothing, and a run with stale locks notifies the System
  Admins once per title per 7 days (kind `followed_change`, `notify_emit` dedupe
  `title_window`). No follower-resolution function exists on main, so the tick notifies
  System Admins; L4-1's follower fan-out (m-10) is the seam.
- The export lists the open locks (records + columns) as CSV or JSON; it never includes
  unlocked history.

The settings door is `lock_bulk_settings_json()` /
`admin_set_lock_bulk_settings(jsonb, reason, version)` (System Admin only, reason +
step-up + If-Match, audited as `lock_bulk_settings_update`).
