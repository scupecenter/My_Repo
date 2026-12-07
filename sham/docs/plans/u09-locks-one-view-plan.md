# U-09 plan
1. 4814 `locks_open` and `lock_set` (this change).
2. Add register_record and register_column kinds to entity_locks, copy open rows, re-point reg_lock_check to ent_lock_check, parity test on both.
3. Site workflow locks as a kind, same method.
4. One lock screen over locks_open; drop the old tables only in a later reviewed change.
