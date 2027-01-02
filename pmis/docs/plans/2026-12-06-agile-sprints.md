# Sprints, agile reports and cumulative flow (FT-28, FT-29, FT-30)

Migration 4285 (db/sql 202701021423_agile_sprints.sql, mirrored in apps/api/prisma/migrations/202701021423_agile_sprints), contract 0.15.4285. Additive only. Overlap: the dashboard burndown, burn-up and cumulative-flow views (#585, #613) cover the whole project over weekly snapshots; this is the per-sprint layer.

- **Data**: new tables `agile_sprints` (region, dates, goal, capacity, planned, active, completed or cancelled; one active per region), `agile_sprint_items` (task, points, board status; a task is in one live sprint) and `agile_sprint_events` (every add, remove, status and points change). Setting `agile.sprints` {enabled true, default_length_days 14, max_length_days 30, allow_scope_change_after_start true, velocity_window 6}, guarded. Data reset: KEEP rows for the three tables (docs/ops/data-reset.md).
- **API**: `/agile/sprints` (list, create), `/agile/sprints/{id}` (read, patch), `/transition`, `/agile/backlog`, `/sprints/{id}/items`, `/agile/sprint-items/{id}` (patch, delete), `/report`, `/series`, `/agile/velocity`; `GET`/`PUT /settings/agile`.
- **Rules**: reading needs the sites view right in the region, writing the sites edit right. The board never writes the workflow task. Scope changes after the start are events and show in the report as added or removed. Off in Settings refuses new sprints. Every write is audited with a reason.
- **Web**: `/dashboard/agile`: plan a sprint (default length from Settings), start, complete or cancel, the backlog with Add to sprint and points, the board status and points per item, remove, the report, the burndown, burnup and cumulative-flow charts with the table under them, velocity. Settings > Workflow > Sprints. EN and AR with RTL.
- **Tests**: apps/api/test/agile-sprints.test.ts, apps/web/src/pages/Agile.test.tsx.
- **Merge-held**: three new tables and their grants. No new permission key (the sites view and edit rights and `admin.settings` are reused) and no public endpoint.
- Customer docs: `docs/customer/sprints.md`.
