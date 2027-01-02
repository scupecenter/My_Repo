# Register: HSE Indicators (hse_indicators)

Migration 4190 (AH-71 group c, registers best-practice review 2026-12-05). Additive only: no grant, role or permission key is changed.

- New register `hse_indicators` (HSE Indicators / مؤشرات الصحة والسلامة والبيئة) on the register framework of 0019: template, Settings lists, Matrix row, nav entry, data-reset part and declared register links, all seeded by the migration (about 10 fields).
- No new table and no new endpoint. Records, steps, levels and views run through the generic register page and Data entry > Templates.
- The full field list, list catalogues and links are in `pmis/apps/api/prisma/migrations/4190_*/migration.sql` (mirror: `db/sql`).
- Tests: the register's own API test in `apps/api/test`.
- EHS completion (ISDP-06): indicator fields toolbox_talk_count, ppe_compliance_pct, certificates_expired_count, stop_work_count, tower_climb_count and electrical_work_count beside ptw_count, reporting the Permit to Work / PPE / certificate work of migration 4136.
