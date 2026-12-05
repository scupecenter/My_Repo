# O&M permit matrix cells + register task sources (G-C2, G-C7) — records review 2026-12-05

Migration 4200, mirror `db/sql/4200_om_cells_task_sources.sql`.

**G-C2.** `permits_hse_om` had no `matrix_cells` rows — deferred in `053_p11_levels_permits.sql:604` ("O&M has none until the admin names them (B10)") — so every O&M permit approval fell through B10 to the System Admins inbox. This seeds the default (global, region NULL) level-1 (entry) and level-3 (approve) cells, rule `any_one`, **with no assignee**, the same shape as 4148 (G-C1). The owner names the holders in Settings › Responsibility Matrix; `GET /matrix/coverage` reports the cells as `empty` until then, which is the intended state. No assignee, role, grant or permission change.

**G-C7.** `as_built`, `dismantle`, `warehouse` and `warranty_dlp` had matching workflow tasks (D15 'As-Built', E2 'Dismantle (CW and TE)', E3 'Return to warehouse', B14 'CW DLP (warranty) period'; `012_reference_seed.sql`) but no `register_task_sources` row, so the register's approval could never close the task (`reg_link_task()`/`reg_complete_task()` match on `register_task_sources`, `018_registers_core.sql:823-848`). This adds the four links; approval now closes the task and stamps it from the named date field: `as_built.as_built_date`, `dismantle.work_end_date`, `warehouse.doc_date`, `warranty_dlp.start_date` (the DLP period opens at PAC).
