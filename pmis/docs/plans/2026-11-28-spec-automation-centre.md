# Automation centre (over the alert rules)

Status (checked against main 2026-12-09): 6 of 6 points executed, 0 open.



Choices recorded here:

- No second rule engine. The centre reads and creates alert rules (0.15.242 and later). The action is a notification only.
- Templates are a closed list served in the catalogue of `GET /settings/alert-rules`. A template fills the existing create call (same checks, reason and audit row), so no new write path exists.
- Runs: new LOG table `alert_rule_runs` (migration 0614) filled by `alert_rules_runs_record()` in the daily job transaction. A run that fired writes one audit row `alert_rule_run` with no actor, via job, job_name `alert_rules`. A run that found nothing is recorded at most once per 12 hours.
- `GET /settings/alert-rules/runs` lists the last 50 runs for a System Admin.
- Screen: Settings > Alerts > Automation, admin only. Rules show as cards "When / Then", with the last run. Rule editing stays in Manage rules.
- No rights, grants or kinds changed.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | No second rule engine; centre reads and creates alert rules | settings/AutomationCentre.tsx; alert-rules-api.test.ts |
| 2 | Closed list of templates in the catalogue of GET /settings/alert-rules, filling the existing create call | AutomationCentre.test.tsx; alert-rules tests |
| 3 | LOG table alert_rule_runs (migration 0614) filled by alert_rules_runs_record() in the daily job; fired run audited as alert_rule_run | 0614_automation_centre |
| 4 | GET /settings/alert-rules/runs, last 50 runs, System Admin | openapi /settings/alert-rules/runs |
| 5 | Screen Settings > Alerts > Automation, admin only, When/Then cards with last run | settings/AutomationCentre.tsx |
| 6 | No rights, grants or kinds changed | 0614 migration only adds the log table and recorder (grants gates in CI) |
