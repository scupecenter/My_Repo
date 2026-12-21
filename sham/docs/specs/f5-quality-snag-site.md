# F5 quality inspection and snag: same site (migration 0882)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

`quality_inspections.snag_id` had a foreign key (0182, NOT VALID) but nothing checked the site. A trigger (`b_quality_snag_site`, function `quality_snag_site_guard`) now refuses an inspection that names a snag of another site, on INSERT and when `snag_id` or `site_id` changes (`validation_failed`, `/snag_id`, `snag_other_site`). Old rows are not touched and an unrelated update is never blocked by old data. `quality_snag_site_report()` counts rows that already disagree (read only, not granted to the application); the migration prints the count as a NOTICE.

- No new table, so the data reset plan is untouched. No grant, permission or default change. No API or contract change.
- Covered: the Quality projection (`quality_inspections`), relations map row, API test `apps/api/test/quality-snag-site.test.ts`.
- Excluded: fixing old rows (never edited), a screen for the report (a count is enough; ask if wanted).
