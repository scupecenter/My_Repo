# Matrix holders for the eight registers without any (R-G16 / G-C1) — records review 2026-12-05

Migration 4159, mirror `db/sql/4159_matrix_holders_r_g16.sql`. `incidents`, `lessons_learned`, `invoices`, `tools_equipment`, `contract_boq`, `warranty_dlp`, `car_dispatcher` and `financial_advances` had no `matrix_cells` row at all (verified live on `main`: the seeding code of migrations 0020 and 0035 covers the 0019/0025 registers, 0042 covers `procurement_hlc`, 0050/0054 the permit streams, 0070 `site_creation` and 0149 `daily_plan`; no migration seeds a cell for these eight), so every approval fell through B10 to the System Admins inbox.

This seeds the default global (region NULL) L1 (entry, cell level 1) and L2 (approve, cell level 3) cells per register, rule `any_one`, **with the default holder roles** — unlike open PR #3043 (migration 4148, same gap), which seeds the cells with no holder and leaves the naming to the admin. The admin still edits every cell in Settings › Responsibility Matrix; the seed only fills a cell that is missing or holderless and never overwrites an admin choice, and a second run writes nothing.

Holder defaults:

| Register | L1 (entry) | L2 (approve) | Basis |
| --- | --- | --- | --- |
| `incidents` | Site Engineers (CW), Site Engineers (TE) | CW Team Lead, TE Team Lead | Quality / Issue Log pattern of 0020 and 0035 |
| `lessons_learned` | Project Support | Project Manager | Risk Register pattern of 0020 and 0035 (project-level register) |
| `invoices` | Project Support | Project Manager | Money approval by the Project Manager, as for Contractors and Risks |
| `tools_equipment` | Inventory Supervisor | Project Support | Warehouse pattern of 0020 |
| `contract_boq` | Project Support | CW Team Lead | Procurement / GECOL / HLC pattern of Q90 |
| `warranty_dlp` | Site Engineers (TE), HOTO Engineer | TE Team Lead | Readiness & Handover pattern of 0020 and 0035 |
| `car_dispatcher` | Fleet Dispatcher | Fleet Dispatcher | Migration 0824: the holder of the Car Dispatcher row is the Car Dispatcher |
| `financial_advances` | Finance Officer | Finance Officer | Owner answers Q508 (Finance L1 records, Finance L2 approves) and Q512 (expenses are approved by the Finance L2) |

The six rows without an owner answer follow the 0020 convention (ASSUMPTION, open question Q85): the owning team enters, the Team Lead of the stream — or the Project Manager for the project-level registers — approves.

Not covered: `acceptance_tests` and `tenders` were added after the 2026-12-05 review (migrations 1131 and 8260) and still seed empty; they are the same gap for a follow-up. `permits_hse_om` stays empty by design (migration 0054: O&M has none until the admin names them, B10).

Tests: `matrix.test.ts` moves the eight out of `EMPTY_SEED` (the `GET /matrix` loop now asserts their L1/L3 cells have holders) and adds a scratch-database test of migration 4159 in the style of the 0035 test (exact role codes, never overwrites an admin choice, second run writes nothing); the six register suites that asserted "seeds no matrix holder" now assert the seeded holders. No API, web or contract change: `GET /matrix` already returns the rows, and the seeded cells are data.
