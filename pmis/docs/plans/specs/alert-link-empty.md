# Empty-link reminder (decision 4)

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Four items the spec itself defers ("each needs its own source, queued"): SLA breach, failed test/NCR opening a snag, #967 follow-up, expiry for the four non-register-date modules


Status (checked against main 2026-12-09): 5 of 9 points executed, 4 open.

Alert kind `link_empty` in the existing alert rules (Settings > Alert rules, migration 1083, contract 0.15.929). Params `register_key?`, `field_code?`, `min_rows` (1 to 100000, default 1). Weekly, once per active declared link (`register_links`) that has at least `min_rows` current, not voided records whose link field is empty. Same audience, templates, journal and mail rule as every alert kind. Notifications only: no write to any record, no blocking.

Reuse: the `alert_rules` table, `alert_rule_params_errs`, `alert_rules_run`, `alert_rule_notify` and the Settings form of `link_orphans`.

Rollout: applies to every register that has a declared link (the catalogue decides, nothing hard-coded). Other decision-4 kinds: expiry is `date_approaching` (any register date field), dangling links are `link_orphans`. Not built here: SLA breach (#641), failed test or NCR opening a snag, #967 follow-up, expiry for Warehouse, Fleet, Lease and Warranty/DLP (their dates are not register fields): each needs its own source, queued.

## Done (verified 2026-12-09)

link_empty kind with params register_key/field_code/min_rows (alert-rules.service.ts line 106); migration 1083; contract 0.15.929
