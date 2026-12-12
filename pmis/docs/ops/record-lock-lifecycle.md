# Record lock lifecycle — operations

The lifecycle of a lock: auto-lock on state, warning mode, scheduled locks and gate expiry
(contract 0.15.10441, migration 10441). It builds on the record locks (`entity_locks`, 0565)
and the column-lock settings (`lock_settings`, 10440).

## Stores

- `lock_auto_rules`: one enabled rule per (kind, state) with the fixed automatic reason.
  A rule fires only for its (kind, state); a kind with no rule never auto-locks.
- `lock_schedules`: a scheduled lock is a schedule row, not a lock row — no lock row means no
  block, so a future-dated schedule never blocks through the 0565 door. The hourly tick
  creates the lock row when the start arrives and expires it when the end arrives.
- `lock_settings` key `locks.records.lifecycle`: warn mode per kind, default expiry days,
  stale review days, gate expiry — all off/empty by default except stale review (90 days).

## Rules that never bend

- A transition never fails because of a lock rule: `lock_apply_auto_on_transition` returns a
  skipped outcome when the door refuses (the five kinds refuse until L4-1 extends the door),
  when the target is already locked, or when no rule matches. The created lock is audited
  (`record_lock_auto`, with the rule and the transition).
- A warning never covers a delete or a critical workflow step: `ent_lock_check_warn` answers
  block for a delete, and `lock_warn_override` records every override in the audit
  (`lock_warn_override`, with the actor, the fields and the reason). The lock stays.
- A lock with no end needs explicit confirmation at creation, unless the default expiry
  (`locks.records.default_expiry_days`) fills the end in.
- The hourly tick (`lock_lifecycle_tick`, wired into the hourly policy step) is idempotent:
  a later run finds nothing to activate or expire twice. Automatic activation and expiry are
  recorded in the system log (`lock_lifecycle_tick`) plus an in-app notice to the System
  Admins (kind `followed_change`, deduped by title for 7 days); the system actor is marked
  with the nil UUID on `unlocked_by`, because `log_audit_write` needs a signed-in actor
  and a tick has none. The unlock reason on the row names the automatic cause.
- A gate lock (`expiry_rule` `next_gate`) expires when the next gate of the same project opens
  or records its decision (`lock_expire_gate_locks`), only when gate expiry is enabled
  (`locks.pmo.gate_lock_expiry`).

The settings door is `lock_lifecycle_settings_json()` /
`admin_set_lock_lifecycle_settings(jsonb, reason, version)` (System Admin only, reason +
step-up + If-Match, audited as `lock_lifecycle_settings_update`). The workflow-transition
writer calls `lock_apply_auto_on_transition(kind, id, state, transition)` with the acting
user; the gate-transition writer calls `lock_expire_gate_locks(project, gate)`.
