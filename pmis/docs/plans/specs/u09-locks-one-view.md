# U-09 One lock model, first slice (migration 4814)

Today there are three lock stores: register locks (0103), entity locks (0565) and the site workflow locks (sites.workflow_locks, 0085).

This slice adds, without moving any table or row:
- `locks_open`, a security-invoker view: every open lock as kind, target, scope, reason, who, when. Kinds: register_record, register_column, wh_item, wh_movement, daily_plan, daily_plan_row, their column kinds.
- `lock_set(kind, target, version, locked, reason)`, a door that sends the request to the door that already owns the kind (`reg_record_lock_set`, `ent_lock_set`, `site_workflow_locks_set`). Administer right, reason, step-up and the audit row are those of that door. Unknown kind refused.

No new permission key, role or widening. No change to any lock check.

Step 2 (migration 4819): register record locks mirrored into `entity_locks` (kind `register_record`, copy plus a trigger, `lock_parity()` empty), with no change to any check or door; `ent_lock_set` is not opened to the kind.

Step 3 (migration 4824): `reg_lock_check` (the one check behind every register write and transition) and the register list flag read `entity_locks` for the record lock; the migration refuses to run when the mirror is not in parity. Same rows, same answer.

Not in this step (what remains): the site sequencing check, a column-lock door by kind; one lock screen over `locks_open`.

## Step 3 (migration 4830): column locks
entity_column_locks.target_kind also allows 'register_column' (same values plus the kind; the register key travels in field_code as register_key.field_code). register_column_locks keeps its door and is mirrored by trigger; column_lock_parity() is the check; reg_lock_check reads the column locks from entity_column_locks (patched in place, refuses to run if parity is not empty). Not folded: the Open sites workflow setting as a kind (a setting row, not a lock table).

## Step 4 (migration 4837): the site workflow setting as a kind
`locks_open` lists an Open site (sequencing locks lifted, `sites.workflow_locks = false`) as the kind `site_workflow_open`: target the site id, scope the site code, reason, who and when from the switch. The setting stays in `sites` and `site_workflow_locks_set` stays its only door (an Open site is a state, not a lock row, so nothing moves and there is no parity to keep). `lock_set('site_workflow', site, NULL, locked, reason)` routes to that door (4814). The view reads `sites` as the caller. No new key, role or widening.

## Step 5 (migration 7112): one check by kind
`lock_check(kind, target, data, custom)` sends the question to the check that already owns the kind: register_record to `reg_lock_check` (the register key read off the record), the entity kinds to `ent_lock_check`, and `site_workflow` to the site sequencing check `swl_site_locked` (a site whose sequencing locks apply is locked; an Open site passes). Same answers, same errors, no caller changes: every existing check stays where it is and keeps its callers. No new key, role or widening. Remaining: a column-lock door by kind; the one lock screen over `locks_open`.
