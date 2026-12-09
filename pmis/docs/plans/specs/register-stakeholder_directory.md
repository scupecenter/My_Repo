# Register: Stakeholder Directory (stakeholder_directory)

Migration 8852 (AH-71 group c and G-9, registers best-practice review 2026-12-05). Additive only: no grant, role or permission key is changed.

- New register `stakeholder_directory` (Stakeholder Directory / دليل أصحاب المصلحة) on the register framework of 0019: template, Settings lists, Matrix row, nav entry, data-reset part and declared register links, all seeded by the migration (about 9 fields).
- No new table and no new endpoint. Records, steps, levels and views run through the generic register page and Data entry > Templates.
- The full field list, list catalogues and links are in `pmis/apps/api/prisma/migrations/8852_*/migration.sql` (mirror: `db/sql`).
- Tests: the register's own API test in `apps/api/test`.
