# ML-07: job runs keep and show what they did

Source: deep review area 5, row ML-07. No schema change: `job_runs.detail` and `job_runs.host` already exist and `GET /admin/job-runs` already returns them (contract `JobRun`).

## API
`JobRunsService.run` accepts a job body that returns `{ n, detail }` as well as a bare count. The detail is stored by `job_run_finish` (the 4000-character cap stays). Counts only, never record content. Jobs given a detail: `alert_rules` (`rules_fired`, `notifications_written`, `kpi_notifications`), `security_alerts` (`alerts_raised`), `daily_plan`, `daily_digest`, `weekly_digest` (`people_notified`), `link_triggers` (`proposals`).
Not included: "rules evaluated". The job's database role has no direct read of `alert_rules`, and widening table access is outside this PR; the count of enabled rules can follow with a definer function once the owner approves it.

## Web
`JobRun` gains `detail` and `host`. The Job Runs table has a Detail column: an expandable list of the keys and values, the host, and a link to the screen the job works on (alert rules, security alerts, daily plan, inbox, system log). Rows without detail show a dash.

## Tests
`logs-core.test.ts` (detail stored, bare count leaves it empty, `security_alerts` detail), `logs.test.tsx` (the expandable detail and the link).
