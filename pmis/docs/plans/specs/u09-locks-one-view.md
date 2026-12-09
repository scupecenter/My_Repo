# U-09 One lock model, first slice (migration 4814)

Status (checked against main 2026-12-09): 3 of 6 points executed, 3 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Remaining: column locks and site sequencing check as kinds: not built
- Remaining: site workflow setting as a kind; column-lock door by kind: not built
- Remaining: one lock screen over locks_open: not built


Today there are three lock stores: register locks (0103), entity locks (0565) and the site workflow locks (sites.workflow_locks, 0085).

This slice adds, without moving any table or row:
- `locks_open`, a security-invoker view: every open lock as kind, target, scope, reason, who, when. Kinds: register_record, register_column, wh_item, wh_movement, daily_plan, daily_plan_row, their column kinds.
- `lock_set(kind, target, version, locked, reason)`, a door that sends the request to the door that already owns the kind (`reg_record_lock_set`, `ent_lock_set`, `site_workflow_locks_set`). Administer right, reason, step-up and the audit row are those of that door. Unknown kind refused.

No new permission key, role or widening. No change to any lock check.

Step 2 (migration 4819): register record locks mirrored into `entity_locks` (kind `register_record`, copy plus a trigger, `lock_parity()` empty), with no change to any check or door; `ent_lock_set` is not opened to the kind.

Step 3 (migration 4824): `reg_lock_check` (the one check behind every register write and transition) and the register list flag read `entity_locks` for the record lock; the migration refuses to run when the mirror is not in parity. Same rows, same answer.

Not in this step (what remains): the column locks and the site sequencing check, register column locks and the site workflow setting as kinds, a column-lock door by kind; one lock screen over `locks_open`.

## Done (verified 2026-12-09)

- Step 1 locks_open view and lock_set door (4814): db/sql/4814_locks_one_view.sql
- Step 2 Register record locks mirrored into entity_locks, lock_parity (4819): db/sql/4819_register_locks_mirror.sql
- Step 3 reg_lock_check reads entity_locks, refuses when not in parity (4824): db/sql/4824_register_lock_check_repoint.sql
