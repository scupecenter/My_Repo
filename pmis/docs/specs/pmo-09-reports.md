# PMO reports (metrics dictionary, OData v4, scheduled reports)

Status: built (contract 0.15.9649, migration 9649). Report outputs only: content, dictionary, OData, scheduling. Export formats and delivery (mail, file) are the separate export item and are not built here.

## What it is

A metrics dictionary, a portfolio aggregation over the shared report scope, three OData v4 datasets over the BI feed, and scheduled reports. A direct count matches the record count when the details are opened; a weighted indicator shows its formula, its inputs and its coverage ratio. The dashboard and the export use the same scope: the region, the as-of date and the row security of the caller are applied before any aggregation, never after it.

## Rules

- Setting `pmo.metrics_dictionary`: the metrics, each with a key, a title and a definition in EN and AR, a kind (`direct` or `weighted`), a formula, inputs (`{name, source}`), a source (`sites`, `dash_project_status` or `dictionary`), a drill (`sites`, `values` or `none`), a unit and an active flag. Eight metrics are seeded: four direct (`sites_active`, `sites_cancelled`, `sites_with_phase`, `sites_without_progress`) and four weighted (`portfolio_progress`, `portfolio_planned`, `portfolio_ahead`, `metrics_coverage`). Changed only through `admin_set_pmo_metric` / `admin_delete_pmo_metric` (System Admin, reason, If-Match version, audit rows `pmo_metric_save` / `pmo_metric_delete`). A metric used by a schedule cannot be deleted; a save that changes nothing is refused.
- Setting `pmo.reports`: `{unattended: false, default_window_days: 30, max_rows: 100}`. Changed only through `admin_set_pmo_reports` (System Admin, reason, If-Match version, audit row `pmo_reports_update`). The switch is OFF by default: no unattended run starts while it is off.
- Setting `pmo.report_schedules`: the caller's own schedules, at most 20 per owner. A schedule names one report (`portfolio`), at most 20 metrics, at most one region, an optional `from`/`to` window, and at most 20 recipients restricted to report readers (a recipient must hold the dashboard view right, checked live at save time; delivery itself is the separate export item). Changed only through `pmo_report_schedule_save` / `pmo_report_schedule_delete` (own items only, audit rows `pmo_report_schedule_save` / `pmo_report_schedule_delete`).
- Runs live in one table, `pmo_report_runs` (id, schedule, owner, report key, scope, status, result, error, idempotency key, started/finished at). A run is recorded idempotently by its schedule and due instant, so a second run of the same due instant replays the same row. A run stores the computed snapshot; no mail is sent and no file is written here.
- The portfolio aggregation is `pmo_reports_portfolio_json(region, as_of)`: one row per site in scope, with progress and planned percentages, and the totals (site count, measured count, coverage ratio, progress, planned, ahead). Per-site progress comes from one run of the project-status engine for the whole scope (`pmo_progress_rows`, group_by site), never one engine run per site; the dictionary is the single definition of every metric, and a weighted value recomputes from its numerator and denominator over the drill-down rows. A site counts as measured only when the project-status engine returns activities and a numeric progress. The scope is the region parameter, the caller's dashboard-view regions, and the dashboard site set (`pmis.dash_sites`), all applied before aggregation.
- A direct metric value is `pmo_metric_value(key, region, as_of)`; its drill-down is `pmo_metric_drill(key, region, as_of, limit)` with the same predicates, so the direct count equals the drill-down count. A weighted metric carries its formula, its inputs, its numerator and denominator, and its coverage ratio.
- The OData datasets are `pmo_metrics`, `pmo_portfolio` and `pmo_report_runs`, served by `PmoBiSource` over the BI feed gate (`bi_feed_gate`) and the same token scope (`reports:bi_read`). The allowlist seam is `pmo_odata_allowed(key)`: it reads `odata.datasets` once the setting lands (its PR is #3849) and serves under the feed gate until then. The OData helpers (`src/bi/odata.ts`) support `$top`, `$skip`, `$select`, `$orderby`, `$count` and a `$filter` subset; anything else answers 400 with the option named.
- No job runs as a person. When the owner opens the schedules, each due schedule of the owner runs in that same request, through the same run path, under the owner's own session, grants and region rules. Once an hour the unattended pass runs the schedules their owners marked unattended, while the switch is on, each in a transaction as its owner, guarded by the advisory lock `sham.pmo_report_schedules`. The job registry code is `pmo_report_schedules`.
- The PMO type is a setting (Supportive, Controlling, Directive, Strategic); every feature and every setting exists in every type. The type is never read in this build and no feature is gated by it.

## Reused

- The BI feed (migration 1701): the gate, the token scope, the paging and row cap, the per-read audit, and the `BiDatasetSource` interface. The PMO source is connected in `bi.providers.ts`; the feed itself is untouched.
- The OData helpers (`src/bi/odata.ts`): the query parsing, the filtering, the service document and the `$metadata` document.
- The Report Center (#3474, still open) and the PDF engine (#1994, still open): consumed, not rebuilt. The Report Center is the source the feed already knows; the scheduled reports of this item store a snapshot and do not send mail or write a file.
- The `odata.datasets` setting (#3849, still open): consumed through the `pmo_odata_allowed` seam.
- The schedules pattern (0251): items in a settings key, a due instant in the calendar timezone, an owner-only list, save/delete/mark, an idempotency key of schedule and due instant.
- The dashboard aggregation (`dash_project_status`, `dash_sites`, `wf_actor_regions('dashboard', 'view')`): the same scope the dashboard shows.

## New (each one is a decision of the owner of the system, drafted here, not assumed)

- The metrics dictionary setting and its eight seeded metrics, with the admin doors and the audit rows.
- The portfolio aggregation (`pmo_reports_portfolio_json`, `pmo_site_progress`, `pmo_in_scope_site`) and the metric value and drill-down functions.
- The runs table `pmo_report_runs` with its row security and the record/finish/list/read functions.
- The schedule functions (`pmo_report_schedule_save`, `pmo_report_schedule_delete`, `pmo_report_schedule_mark`, `pmo_report_schedules_due_unattended`) and the unattended hourly pass.
- The OData endpoint (`GET /bi/odata`, `GET /bi/odata/$metadata`, `GET /bi/odata/:key`) over the same source and gate as the JSON feed.
- The API surface `GET/PUT/DELETE /pmo-reports/metrics…`, `GET /pmo-reports/portfolio`, `GET/PUT /pmo-reports/settings`, `GET/PUT/DELETE /pmo-reports/schedules…`, `POST /pmo-reports/schedules/:id/run`, `GET /pmo-reports/runs…`, and the web client `apps/web/src/api/pmoReports.ts` (hooks only; no page yet).
- The Prisma model `PmoReportRun`.

## Isolation

The PMO reports are one removable stack: the folder `apps/api/src/pmo-reports`, migration 9649 (settings, functions, runs table), the test `pmo-reports.test.ts`, the web client and this spec. It reads the dashboard aggregation and the BI feed through their existing interfaces and adds no grant beyond the runs table narrowing in `app_grants.sql`. Removing it means deleting the folder, the migration, the test, the web client and the two spreads in `app.module.ts`, and the `pmo_report_schedules` line in `job-gate.ts`.

## Steps

1. Migration 9649: settings, dictionary, portfolio, runs table, schedule functions, audit rows (this PR).
2. API: the dictionary service and controller, the scheduled reports service and controller, the PMO BI source, the OData controller (this PR).
3. Web client hooks (this PR); the reports page itself is a separate step.
4. Tests on PostgreSQL in CI (`pmo-reports.test.ts`): dictionary, admin doors, settings switch, schedules, run-now, unattended, OData (this PR).
5. OpenAPI: 18 routes, 12 schemas, version entry 0.15.9649 (this PR).

## Known gaps

- The reports page is not built; only the web client hooks are here.
- The generated API types (`schema.d.ts`) are regenerated after this PR lands (`npm run gen:api`); the web client uses local types until then.
- The Report Center send hookup (mail, file) waits for #3474 and #1994; the `odata.datasets` allowlist waits for #3849.
- A schedule names only the `portfolio` report; other reports are added by seeding their metrics and their computation.

## Engine unification package C — dictionary adapter

The dictionary tables of #3913 (`pmo_metric_definitions` +
`pmo_metric_inputs`) are the single source. `pmo.metrics_dictionary` is a
migrated adapter: migration 9649 copies setting-only definitions into the
tables once, `pmo_metrics_json()` / drill / OData / scheduling read through
`pmo_dictionary_items()` (tables first, setting fallback only when #3913 is
absent), and `admin_set_pmo_metric` / `admin_delete_pmo_metric` write through
to the tables in the same transaction (`pmo_dictionary_sync_from_setting()`),
keeping the setting as a mirror for older readers. `source` in the read
response names which source served the items.

## Full settings + integrity (engine completeness)

`pmo.reports` complete settings (admin chooses/activates only, reason + If-Match + audit): `enabled` (true), `odata_enabled` (true), `scheduled_enabled` (true), `unattended` (false), `default_window_days` (30, 1-90), `max_rows` (100, 10-500), `drill_limit` (100, 1-500), `max_schedules_per_owner` (20, 1-100), `run_retention_days` (365, 30-3650, job-only purge `pmo_report_runs_purge()` hourly), `notify_on_run` (false), `notify_on_failure` (true; central `notify()` pipeline governs channels/policy, recipients = owner + schedule recipients). Switches are enforced in `pmo_metric_value`/`pmo_odata_allowed`/due-unattended; a partial settings save merges omitted fields from current values, never resets them.
Metric integrity: unit is an enum matching the dictionary tables; input names are unique; an active metric needs at least one input and a computation (only the 8 seeded keys may be active until a new computation lands — an active metric without one would break BI/Report Center/scheduled consumers). Value and coverage are `null`, never a fake 0, when the denominator is 0. Write-through sync touches only the edited key, so table-side edits to other metrics are never overwritten by a setting save. Admin page: Settings > Data > PMO metrics (System Admin) lists the whole
dictionary (`items` = the live-computable subset, `stored_items` = the
stored-value definitions of the dictionary tables, `source` names the single
source) with create/edit/delete through the same doors (client validation
mirrors the door; the door's errors are shown), plus the full `pmo.reports`
settings form. Every save carries a reason and is audited.
One value door: `pmo_metric_value_unified(key, region, as_of)` is what the
API, BI/OData, scheduled runs and Report Center read. The 8 computable
metrics compute live (`value_source: live_compute`); any other active
definition reads its stored value from `pmo_metric_values` (scope `all`,
latest `ref_date` on or before as-of, region-matched row preferred;
`value_source: stored`, with `status`, `contributor`, `computed_at`).
Unavailable is `value: null` with `unavailable_reason`, never a fake 0; the
portfolio aggregation likewise answers null ratios at a zero denominator.
Kind `derived` is the stored-value kind and may be active; direct/weighted
still need a live computation to be active. The aggregation is
`pmo_reports_portfolio_json(region, as_of)`; `pmo_portfolio_json(uuid, uuid)`
is the foundation bundle's portfolio record door, so the names never collide.
`default_window_days` is consumed by scheduled runs: with no schedule
from/to, the run window is the last `default_window_days` days ending at the
as-of, recorded as `result.window {from, to, days, source}`.
Notifications: manual, due-on-open and unattended runs all notify through
the central `notify()` pipeline per `notify_on_run`/`notify_on_failure`,
once per due instant (an idempotent replay does not re-notify).

## Binding merge order and tables-first writing (2026-12-12, architecture priority 2)

#3913 (migration 9645, the dictionary tables `pmo_metric_definitions` +
`pmo_metric_inputs`) merges **before** this PR (#3874, migration 9649).
Merging in the other order would let the `pmo.metrics_dictionary` setting
copy overwrite table definitions and silently lose admin edits.

Metrics writing is tables-first: `admin_set_pmo_metric` and
`admin_delete_pmo_metric` write the dictionary tables first and regenerate
the setting from them as a mirror for older readers, in the same
transaction. No path writes the setting first and copies it back.
