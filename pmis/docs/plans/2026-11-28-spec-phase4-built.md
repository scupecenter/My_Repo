# Phase 4 acceptance pack: built
Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.
- `POST /exports/zip` takes `pack: acceptance` with `site_id` only. Same zip job, region scope, virus-scan rule, audit and export lock; no new dependency, no public link.
- Included: approved current files whose document type code is PAC, FAC or HOTO (also with a prefix or suffix such as B13_PAC). Folder per document type, `INDEX.txt` (English and Arabic), `manifest.csv`.
- Web: button on the site Documents tab, labels in English and Arabic, mock, test. Docs: customer page and README row.
- Places covered: Documents tab, zip job, audit, export lock. Excluded: Settings, matrix, lookups, filters, dashboards, notifications, search (nothing new to configure; rights are the existing download right).

## Done (verified 2026-12-09)

- zip.service.ts (pack enum acceptance, scope check, lines 30-135); @Post('exports/zip') in documents.controller.ts
- accompanying tests
