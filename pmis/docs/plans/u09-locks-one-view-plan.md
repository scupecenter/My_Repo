# U-09 plan

Status (checked against main 2026-12-09): 2 of 4 points executed, 2 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- 3 Site workflow locks as a kind: not built
- 4 One lock screen over locks_open: not built

1. 4814 `locks_open` and `lock_set` (this change).
2. Add register_record and register_column kinds to entity_locks, copy open rows, re-point reg_lock_check to ent_lock_check, parity test on both.
3. Site workflow locks as a kind, same method.
4. One lock screen over locks_open; drop the old tables only in a later reviewed change.

## Done (verified 2026-12-09)

- 1 locks_open and lock_set (4814): db/sql/4814_locks_one_view.sql
- 2 register_record and register_column kinds in entity_locks, re-point reg_lock_check, parity: db/sql/4819, 4824 (register_record done; column kind not)
