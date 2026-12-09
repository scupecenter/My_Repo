# Select all matching rows (N-059)

Status (checked against main 2026-12-09): 6 of 6 points executed, 0 open.


Goal: bulk actions and export work on the whole filtered set, not only the rows loaded on screen.

- When every loaded row of a register table is picked and more rows match the filters, the bulk bar shows "Select all N matching rows".
- The click loads the remaining pages (same list query and paging as scrolling) and picks their ids, up to the limit. The existing bulk loops (set a field, lock, unlock, void, export) then run on that selection through the same per-row paths, so permissions, locks and refusals are unchanged.
- If more rows match than the limit, the first rows up to the limit are picked and a message names the limit.
- Setting: Settings > Screens > Tables (Display) default `select_all_max`, a whole number from 100 to 5000, seeded 2000, optional in the PUT, audited with a reason. It is an organization default only, not a personal Display option or saved-view field.
- Migration 0852 (sql 852) patches `table_display_seed()` and `admin_set_table_display` in place, idempotently. No new table.
- Exclusions: Site Master and the task grid keep their own selection (their lists are fully loaded or keyed differently); only register tables take the new button.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Bulk bar shows "Select all N matching rows" when all loaded rows are picked and more match | components/TableKit.tsx; i18n select_all_matching |
| 2 | Click loads the remaining pages and picks ids up to the limit; bulk loops run through the same per-row paths | pages/Register.tsx, components/TableKit.tsx |
| 3 | Over the limit: first rows up to the limit and a message naming the limit | i18n select_all_capped |
| 4 | Setting select_all_max (100 to 5000, seed 2000, audited, organization default only) | pages/settings/DisplaySettings.tsx; api/display.ts; i18n display_select_all_max |
| 5 | Migration 0852 patches table_display_seed and admin_set_table_display idempotently | migration 0852_select_all_matching |
| 6 | Exclusions: Site Master and task grid keep their own selection | only Register tables reference the new button (TableKit, Register) |
