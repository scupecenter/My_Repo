# C1-13 — Advanced report alert conditions (migration 10320)

Combined proposal v2, wave 0. Depends on R1-3 (schedule runner); builds
against its contract, not its code: schedules live in the settings key
`master_export.schedules` (0251), so condition sets are keyed by schedule
item id and owned by the schedule owner. No public link is involved.

## Items covered

- Relative-change alert condition (% increase/decrease vs previous run).
- Multiple alert conditions (and/or).
- Alert on saved view (E8 — the Report Center side of the link; the general
  alert engine E8 is a separate item and is NOT merged into this one).

## Database (migration 10320)

- Settings key `reports.alert_conditions` with guarded triggers, a strict
  write door (`admin_set_report_alert_conditions`, System Admin + reason +
  If-Match + audit `report_alert_conditions_update`) and a lenient reader.
  Defaults: `relative_threshold_pct` 10, `direction` either,
  `min_absolute` 0, `max_conditions` 10, `max_depth` 3,
  `test_before_save` true. The read door prefers
  `reports.config -> 'alert_conditions'` when R1-2 lands, so the merge is a
  key move, not a behaviour change.
- `report_alert_conditions` (one set per schedule; `saved_view_id`
  REFERENCES `saved_views(id)`; RLS owner-only) and `report_alert_hits`
  (value, previous value, % change, matched conditions, channel).
- Doors: `report_alert_condition_save/get/delete`,
  `report_alert_condition_migrate_legacy` (wraps `{op, value}` into a
  one-condition group; no-op when a set exists),
  `report_alert_condition_record_run` (first run records with NO hit; a hit
  inserts a hit row and one in-app notification `report_alert_hit` to the
  owner with both values and the percentage; a deleted saved view pauses
  evaluation and notifies the owner at most once a week).

## API (`pmis/apps/api/src/reports/report-alert-conditions.*`)

- `GET/PUT /reports/alert-conditions/settings` (If-Match).
- `GET /reports/alert-conditions/:scheduleId`, `PUT`, `DELETE`.
- `POST /reports/alert-conditions/test` — evaluate a tree against a value
  without saving (the editor's "test now" button).
- `POST /reports/alert-conditions/:scheduleId/migrate-legacy`.
- `POST /reports/alert-conditions/:scheduleId/run` — one evaluation by the
  R1-3 hourly worker (or a manual re-check): evaluates the stored tree, then
  records the run. Short-circuit evaluation lives in the pure module
  `report-alert-conditions.evaluate.ts` (no database, no session).
- Permissions: `reports.alert` added to the `reports` module in
  `permissions/catalogue.ts` (was read-only: view/export). Notification kind
  `report_alert_hit` added to `notifications.service.ts` KINDS.

## Web

- `src/api/reportAlertConditions.ts` (react-query hooks),
  `src/lib/reportAlertConditions.ts` (tree helpers),
  `src/components/ReportAlertConditions.tsx` (editor: join and/or, up to 10
  leaves, saved-view link, reason, test-now) + test.

## Tests

- `pmis/apps/api/test/report-alert-conditions.test.ts`: pure evaluator
  (relative change, direction, min_absolute, and/or, nesting, limits,
  legacy migration) + HTTP (settings defaults, test endpoint, save → first
  run no hit → second run hit → hit log → delete → 404, 11-condition 422).

## Notes / integration points

- The R1-3 hourly worker calls `POST .../run` with the value it measured
  (or calls `report_alert_condition_record_run` directly); this PR does not
  run the worker itself.
- Data-reset KEEP registration for the two new tables rides with R1-1's
  reset-list update (same family as saved views).
- OpenAPI entries for the new routes ride with the schema-regeneration PR
  (#3817, held last); the endpoint contract is this document.

`report_alert_hits` is defined once by migration 0900 (PR #3989); this PR merges after #3989 and only adds its condition-mode policies and writes.
