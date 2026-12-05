# ML-07: job runs keep and show what they did

Source: deep review area 5, row ML-07. No schema change: `job_runs.detail` and `job_runs.host` already exist and `GET /admin/job-runs` already returns them (contract `JobRun`).

## API
`JobRunsService.run` accepts a job body that returns `{ n, detail }` as well as a bare count. The detail is stored by `job_run_finish` (the 4000-character cap stays). Counts only, never record content. Jobs given a detail: `alert_rules` (`rules_enabled`, `by_kind`, `rules_fired`, `notifications_written`, `kpi_notifications`), `security_alerts` (`alerts_raised`), `daily_plan`, `daily_digest`, `weekly_digest` (`people_notified`), `link_triggers` (`proposals`).
Rules evaluated: migration 6203 adds `alert_rules_job_summary()`, a narrow definer reader (enabled rules, per kind). It answers only inside the signed job context named `alert_rules` with no signed-in person; any other caller is refused (`insufficient_privilege`). Owner pmis_definer, REVOKE PUBLIC, EXECUTE to pmis_app, counts only, no table grant. Contract 0.15.6203.

## Web
`JobRun` gains `detail` and `host`. The Job Runs table has a Detail column: an expandable list of the keys and values, the host, and a link to the screen the job works on (alert rules, security alerts, daily plan, inbox, system log). Rows without detail show a dash.

## Tests
`logs-core.test.ts` (detail stored, bare count leaves it empty, `security_alerts` detail), `logs.test.tsx` (the expandable detail and the link).
