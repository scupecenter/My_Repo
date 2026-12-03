# Export download lifetime as an Ops limit (migration 2801)

Audit finding (export path): the 7-day download lifetime of a finished export was hard-coded in `doc_job_update` (`db/sql/037_documents.sql`), the only export/import option with no Settings control.

## Change

- `ops_limits_catalogue()` gains `export.download_days` (group exports, unit days, default 7, the number the system used before; min 1, max 30). Settings > Security > Limits shows and edits it with the other limits: reason, step-up, audit, version.
- `doc_job_update` sets `expires_at = now() + ops_limit('export.download_days') days` when a job finishes. Running and queued jobs are untouched; a job that already expired stays expired.
- Contract: `OpsLimitKey` enum gains the key (0.15.2801). No path or schema shape change. No table, column, permission key or role.

## Checks

- Mirror `db/sql/2801_export_download_days.sql` and the prisma migration are byte-identical (cmp).
- Mock catalogue row added so the Settings page renders the control in tests; `opsLimits.test.tsx` gains a save-with-reason test for it. EN/AR label, hint and `unit_days`.
- schema.d.ts regenerated from the contract; the regen also absorbed two drifts where main's schema.d.ts was behind main's contract (the `/import-header-aliases` path and the health-check description). API and web suites: CI.

# Follow-up: template blank rows as an Ops limit (migration 2774)

Audit finding (generated-template path): `BLANK_ROWS = 300` in `templates.service.ts` decided how many empty rows a generated register template formats and validates (drop-downs, date and number rules). A register expecting more typed rows lost the checks past row 300. Now `template.blank_rows` (default 300, 50 to 5000), read through `limit()` like the other template limits. Stacked on migration 2773.
