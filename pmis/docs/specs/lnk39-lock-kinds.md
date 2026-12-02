# LNK-39: lock kinds are a catalogue

Gap: `entity_locks` (0565, 0566) accepted four fixed kinds (wh_item, wh_movement, daily_plan, daily_plan_row). The list sat in two CHECK constraints and in three functions, so a new kind meant editing all of them.

## What changes (migration 4036, contract 0.15.4036)
- `ent_lock_kinds()`: the one list (kind, label, record lock, column lock, right). Six kinds: the four above plus `register_record` and `site`.
- The fixed CHECKs on `target_kind` become a format check. The catalogue decides what is accepted: `ent_lock_require` (record locks) and `ent_column_lock_set` (column locks, patched in place, idempotent).
- `register_record`: the administer right of the record's register in its region (`reg_require_grant`). `site`: administer on module `sites` in the site's region.
- `ent_lock_list` labels the new kinds (register key, site code).
- Guard: `ent_lock_row_guard` + trigger on `register_records` (data, custom, state) and on `sites` (name, region, coordinates). A locked record refuses an interactive change with 403 `register_locked`. System Admin exempt; no actor (background work) passes. Site roll-ups and progress writes are not guarded.
- `GET /entity-locks/kinds` (`ent_lock_kinds_state()`): the catalogue with open locks per kind, for the Settings list.

## Not changed
No table, grant, role, permission key or setting key. The register locks of 0103 and the site workflow locks stay as they are (the unification doc U-02 moves them later). No lock exists after the migration, so behaviour is unchanged until someone locks.

## Adding a kind later
One line in `ent_lock_kinds()`, one branch in `ent_lock_require`, one label branch in `ent_lock_list`, one entry in `LOCK_KINDS` (a test compares the SQL and API lists).

## Tests
`apps/api/test/lock-kinds-catalogue.test.ts` (real DB): catalogue equals API list; kinds endpoint; lock and unlock a site with label and audit; unknown kind 422, missing target 404, column lock on a record-only kind refused; register record lock passes background writes.
Not covered by a test: the refusal of an interactive non-admin write on a locked register record or site (needs an actor with record edit rights; CI first run).
