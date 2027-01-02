# Matrix holder cells for the eight registers (G-C1) — records review 2026-12-05

Migration 4148, mirror `db/sql/202701021656_matrix_holder_cells.sql`. `incidents`, `lessons_learned`, `invoices`, `tools_equipment`, `contract_boq`, `warranty_dlp`, `car_dispatcher`, `financial_advances` had no `matrix_cells` row: every approval fell through B10 to the System Admins inbox.

This seeds the default (global, region NULL) level-1 (entry) and level-3 (approve) cells per register, rule `any_one`, **with no assignee** — the owner names the holders in Settings › Responsibility Matrix; `GET /matrix/coverage` reports the cells as `empty` until then, which is the intended state. No assignee, role, grant or permission change.
