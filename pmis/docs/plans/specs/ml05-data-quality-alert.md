# ML-05: the data quality checks raise an alert by themselves

Source: deep review area 5, row ML-05 (owner rule: most complete and accurate; new job-gated functions covered by the owner's standing approval relayed by main).

## Problem
The checks of Settings > Data > Quality (0476) were pull-only. A new orphan, an out-of-order date or a site without a contractor waited until someone opened the report.

## Design
- Daily step `data_quality_alert` in `JobRunsService` (the `backup_check` pattern: every 6 hours, 3 minutes after start, dedup makes later runs of the day no-ops). It is a recorded `job_runs` row.
- Migration 6206 (owner pmis_definer, REVOKE PUBLIC, EXECUTE pmis_app on the two doors): `data_quality_job_gate` (internal), `data_quality_job_counts` (the counts of each enabled check over all regions; settings from `data_quality_cfg`, so the report's own switches decide), `data_quality_job_run` (one in-app notification, kind `alert_rule`, per System Admin and per check with a count above 0, per day, in the user's language; link `/admin/settings/data/quality?check=<check>`; one audit row `data_quality_alert_job`, no actor, via job). Counts only, never a field value.
- The gate answers only in the signed job context `data_quality_alert` with no signed-in person; an admin, another job and a plain request are refused (`insufficient_privilege`).
- Web: the Quality screen opens on the check named in `?check=`.
- Contract 0.15.6206 (additive, no endpoint change). No table, no permission key, no role.

## Tests
`ml05-data-quality-alert.test.ts` (refusals, counts, dedup per day, audit row, off and empty settings); web `DataQualityCheckParam.test.tsx`.

## Admin toggle (restored from PR 3000)
The scheduler registry row `data_quality_alert` (Settings > Schedules, `job_enabled`, a missing row means on) switches the daily alert off; `data_quality_job_run()` returns 0 while it is off. The report settings (`data_quality.report`) still choose the checks.

## Schedule
The job runs as a step of the 02:00 (Africa/Tripoli) daily job (`JobsService`), not on its own timer or at start-up. Its count is `dataQualityAlerts` in the daily job result and `data_quality_alerts` in the `job_runs` summary.
