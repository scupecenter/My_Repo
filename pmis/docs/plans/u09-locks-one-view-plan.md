# U-09 plan
1. 4814 `locks_open` and `lock_set` (this change).
2. Add register_record and register_column kinds to entity_locks, copy open rows, re-point reg_lock_check to ent_lock_check, parity test on both.
3. Site workflow locks as a kind, same method.
4. One lock screen over locks_open; drop the old tables only in a later reviewed change.

## Step 4: site workflow setting as a kind (migration 4837)
- `locks_open` gains `site_workflow_open` (view only, nothing moves). Test in `u09-locks-one-view.test.ts`: Open through `lock_set`, listed, locked again, gone.
- Remaining after this: the site sequencing check, a column-lock door by kind, the one lock screen over `locks_open`.

## Step 5: the one lock list screen
- `GET /locks/open` over `locks_open`, Settings > Security > Open locks, read only. See `docs/specs/u09-lock-screen.md`. No migration.
- Remaining: the site sequencing check, a column-lock door by kind, dropping the old tables later.
