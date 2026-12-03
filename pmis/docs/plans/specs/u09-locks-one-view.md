# U-09 One lock model, first slice (migration 4814)

Today there are three lock stores: register locks (0103), entity locks (0565) and the site workflow locks (sites.workflow_locks, 0085).

This slice adds, without moving any table or row:
- `locks_open`, a security-invoker view: every open lock as kind, target, scope, reason, who, when. Kinds: register_record, register_column, wh_item, wh_movement, daily_plan, daily_plan_row, their column kinds.
- `lock_set(kind, target, version, locked, reason)`, a door that sends the request to the door that already owns the kind (`reg_record_lock_set`, `ent_lock_set`, `site_workflow_locks_set`). Administer right, reason, step-up and the audit row are those of that door. Unknown kind refused.

No new permission key, role or widening. No change to any lock check.

Not in this step (what remains): moving register locks and site workflow locks into `entity_locks` as kinds with one table and one check (`ent_lock_check`), which means re-pointing `reg_lock_check`, the transition dispatcher and the site sequencing check, copying open lock rows, and a parity test per kind on the live data; a column-lock door by kind; one lock screen over `locks_open`.
