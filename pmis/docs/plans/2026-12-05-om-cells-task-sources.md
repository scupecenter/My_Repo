# O&M permit matrix cells + register task sources (G-C2, G-C7) — records review 2026-12-05

Migration 4200, mirror `db/sql/4200_om_cells_task_sources.sql`.

**G-C2.** `permits_hse_om` had no `matrix_cells` rows — deferred in `053_p11_levels_permits.sql:604` ("O&M has none until the admin names them (B10)") — so every O&M permit approval fell through B10 to the System Admins inbox. This seeds the default (global, region NULL) level-1 (entry) and level-3 (approve) cells, rule `any_one`, **with no assignee**, the same shape as 4148 (G-C1). The owner names the holders in Settings › Responsibility Matrix; `GET /matrix/coverage` reports the cells as `empty` until then, which is the intended state. No assignee, role, grant or permission change.

**G-C7 (taken out).** Task sources for `warehouse` E3 and `warranty_dlp` B14 are not seeded: B14 is computed, not an approval task (as 4275 records), and the E3 date field (`doc_date`) is not agreed; warehouse is also not site scoped. Both are open questions in docs/plans/specs/auto-4-task-source-rules.md (Decisions for Ahmed). as_built D15 and dismantle E1 are seeded inactive by 4275, and dismantle E2 is not mapped (CW and TE parts).
