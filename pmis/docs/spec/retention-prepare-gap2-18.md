# Record retention, prepare-only (GAP2-18, migration 8931)

GAP2-18 asks for record retention. Deleting business records is destructive, so the system does not
delete: it **prepares**. A System Admin sets keep-days per register, runs a dry-run that counts what a
purge *would* touch, checks that a recent successful database backup exists, and confirms the
preparation with the typed phrase `PREPARE`. There is no delete door, no purge job and no code path
that removes, marks or locks a business row.

## Setting

`retention` = `{"enabled": false}`. Off by default (new automatic options stay off). Read with
`retention_settings_json()`, switched with `admin_set_retention(cfg, reason, version)`
(`GET`/`PUT /retention/settings`, If-Match, audit `retention_settings_update`). While off, every write
door refuses (422 `retention is off`); the reads stay open so an operator can inspect the rules and
runs of a switched-off area.

## Rules

`retention_rules`: one row per register (UNIQUE `register_key`, validated against
`register_definitions`, unknown register refused 422), `retain_days` (30 to 36500), English and
Arabic display names, `active`. Saved with `retention_rule_save` (`POST /retention/rules`, upsert),
listed with `retention_rules_json` (`GET /retention/rules`). KEEP in the project data reset
(configuration, like `sla_rules`).

## Dry-run and confirmation

`retention_dry_run` (`POST /retention/dry-run`, reason, optional note) counts, per active rule, the
current register records whose `updated_at` is older than the rule's keep-days, and snapshots
`data_reset_backup()` (the same recent-backup check the project data reset uses). The result is a
`retention_runs` row with status `computed`. `retention_confirm` (`POST /retention/confirm`)
requires the typed phrase `PREPARE` **and** a fresh successful backup at confirm time, then flips the
row to `confirmed`. Runs are listed newest-first with `retention_runs_json` (`GET /retention/runs`,
last 50). `retention_runs` is a DELETE table in the project data reset (part `sites`): run records go
with the project data. Counting is a statement of fact at run time; nothing here promises a later
purge, and a human process outside the system decides what a confirmed preparation means.

## Access and safety

System Admin only (`retention_admin()`); no new permission key. Tables are RLS-enabled and forced
with a definer-only policy; the doors are owned by `pmis_definer` with PUBLIC revoked and EXECUTE to
`pmis_app`, per the established pattern. Every write carries a reason and an audit row. The mirror is
`db/sql/8931_retention_prepare.sql`, byte-identical to the migration. Contract line 0.15.8931.

## Web

The panel lives on Settings > Data > Data reset (`components/RetentionPanel.tsx`, api hooks
`api/retention.ts`): the switch with a reason, the rules list and add form (register picked from the
existing register definitions), the dry-run box with reason and note, the latest run's counts table
with the backup badge, and the typed-PREPARE confirm (the confirm button opens only when the backup
check is green). English and Arabic (RTL), namespace `retention` (28 keys).
