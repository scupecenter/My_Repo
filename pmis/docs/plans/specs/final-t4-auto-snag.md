# FINAL-T4 part 2: automatic snag from a failed result

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

## Behaviour
- Alert kind `result_failed` takes an optional param `auto_snag` {snag_type, severity, scope CW|TE}. Absent: the rule only notifies, as before. The rule is off by default and set per register rule in Settings > Alert rules.
- The daily run raises one snag per rule and record for the records the rule already selects. Memory: the row (rule, `autosnag`, record) of `alert_rule_fires`, written with the snag. A second run, a restart or a correction of the record raises no second snag.
- Nothing is raised when the record has no site, or the snag type or severity is not active; the next daily run tries again. The register record is not written.
- Authored by the internal System actor: `snags.raised_by` and `found_by` = `system_user_id()`. Audit `snag_raise`, actor System, reason `automatic, rule <code>`. Entry-level notice through `qc_notify_level`.

## The System actor
`snags.raised_by` is NOT NULL and `found_by` is a foreign key to `users`, so a snag needs a real users row. The migration inserts one fixed row (`00000000-0000-4000-a000-000000000001`) in the purged tombstone shape of migration 0089: status disabled, deleted_at and purged_at set, placeholder e-mail, no employee ID, phone or external account id, display name System. It has no credential, TOTP, recovery code, session, role, group, delegation or grant, and no sign-in path. No identity, permission or sign-in code changes; the migration role is exempt from the users backstop.

Hidden by the existing rules: the default list needs `deleted_at IS NULL`, the deleted list needs `purged_at IS NULL`, the picker, search and active counts need `status = 'active'` and `deleted_at IS NULL`, and a purged user cannot be restored. Id lookups return the name System, which is wanted for snag and audit history. Reviewed: the users-query sites of the API (all id lookups or already filtered) and the SQL migrations (six unfiltered statements, none affected: no department, employee ID, hold or role). No license or seat count exists. Tests: `system-user.test.ts` (row shape, lists, picker, search, counts, restore/delete/purge refused) and `alert-rules.test.ts` (snag, audit, one per record).

## Options not chosen
- Nullable `raised_by`/`found_by` (no actor row): changes a NOT NULL column read by the quality screens and notices.
- Attribute to the admin who enabled the rule: names a person who did not act.

## Open
- Whether an NCR rejection uses the same path is not covered here.

## Done (verified 2026-12-09)

- migration 1368_alert_auto_snag
- system-user.test.ts
- alert-rules.test.ts
- auto_snag parameter present
