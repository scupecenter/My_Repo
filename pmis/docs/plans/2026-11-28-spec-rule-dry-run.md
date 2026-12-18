# Rule log and dry run

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Migration 1478 (mirror `db/sql/1478_rule_dry_run.sql`), API 0.15.1478. Additive, read only for the data.

- `alert_rule_dry_run_json(rule)`: evaluates the rule as the daily run would today inside a sub-transaction that is always rolled back (the rule is switched on inside it, so an off rule can be previewed). Returns would_fire, notifications and up to 50 targets. Nothing is sent and no journal or audit row stays.
- `alert_rule_log_json(rule, limit)`: last runs and firings of one rule.
- Routes `GET /settings/alert-rules/{id}/dry-run` and `/log`, System Admin (admin.settings check inside the function).
- Choice: inside the rolled-back sub-transaction the chosen rule is switched on and every other rule is switched off, so would_fire, notifications and targets are all this one rule's and the preview is exactly its real run.
- Web: two buttons on each rule card of the Automation centre. EN and AR.
