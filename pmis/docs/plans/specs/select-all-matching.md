# Select all matching rows (N-059)

Goal: bulk actions and export work on the whole filtered set, not only the rows loaded on screen.

- When every loaded row of a register table is picked and more rows match the filters, the bulk bar shows "Select all N matching rows".
- The click loads the remaining pages (same list query and paging as scrolling) and picks their ids, up to the limit. The existing bulk loops (set a field, lock, unlock, void, export) then run on that selection through the same per-row paths, so permissions, locks and refusals are unchanged.
- If more rows match than the limit, the first rows up to the limit are picked and a message names the limit.
- Setting: Settings > Screens > Tables (Display) default `select_all_max`, a whole number from 100 to 5000, seeded 2000, optional in the PUT, audited with a reason. It is an organization default only, not a personal Display option or saved-view field.
- Migration 0852 (sql 852) patches `table_display_seed()` and `admin_set_table_display` in place, idempotently. No new table.
- Exclusions: Site Master and the task grid keep their own selection (their lists are fully loaded or keyed differently); only register tables take the new button.
