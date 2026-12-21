# Phase 4 acceptance pack: built
Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.
- `POST /exports/zip` takes `pack: acceptance` with `site_id` only. Same zip job, region scope, virus-scan rule, audit and export lock; no new dependency, no public link.
- Included: approved current files whose document type code is PAC, FAC or HOTO (also with a prefix or suffix such as B13_PAC). Folder per document type, `INDEX.txt` (English and Arabic), `manifest.csv`.
- Web: button on the site Documents tab, labels in English and Arabic, mock, test. Docs: customer page and README row.
- Places covered: Documents tab, zip job, audit, export lock. Excluded: Settings, matrix, lookups, filters, dashboards, notifications, search (nothing new to configure; rights are the existing download right).

## Done (verified 2026-12-09)

- zip.service.ts (pack enum acceptance, scope check, lines 30-135); @Post('exports/zip') in documents.controller.ts
- accompanying tests
