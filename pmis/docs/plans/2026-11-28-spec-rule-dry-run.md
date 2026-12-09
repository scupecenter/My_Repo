# Rule log and dry run

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Migration 1478 (mirror `db/sql/1478_rule_dry_run.sql`), API 0.15.1478. Additive, read only for the data.

- `alert_rule_dry_run_json(rule)`: evaluates the rule as the daily run would today inside a sub-transaction that is always rolled back (the rule is switched on inside it, so an off rule can be previewed). Returns would_fire, notifications and up to 50 targets. Nothing is sent and no journal or audit row stays.
- `alert_rule_log_json(rule, limit)`: last runs and firings of one rule.
- Routes `GET /settings/alert-rules/{id}/dry-run` and `/log`, System Admin (admin.settings check inside the function).
- Choice: inside the rolled-back sub-transaction the chosen rule is switched on and every other rule is switched off, so would_fire, notifications and targets are all this one rule's and the preview is exactly its real run.
- Web: two buttons on each rule card of the Automation centre. EN and AR.

## Done (verified 2026-12-09)

- alert_rule_dry_run_json in a rolled-back sub-transaction with would_fire, notifications and up to 50 targets: migration 1478_rule_dry_run.
- alert_rule_log_json for the last runs and firings of one rule: migration 1478.
- The dry-run and log routes with the admin check inside the function: apps/api/src/settings/alert-rules.controller.ts and alert-rules.service.ts.
- Only the chosen rule switched on inside the preview: migration 1478.
- Two buttons on each rule card, EN and AR: the automation centre.
