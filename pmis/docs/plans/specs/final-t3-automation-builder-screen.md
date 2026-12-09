# FINAL-T3: automation builder screen (draft spec, nothing built)

Status: draft spec, nothing built. This PR changes only this doc (restored from the closed docs-only draft #1473). Dependent on #1057 (the action seam and runner, docs `2026-11-29-automation-rule-builder.md`): build only after #1057 merges. Scope of this screen: admin only, off by default, built after #1057.

## What exists today
- Main: Settings > Alerts > Automation (`AutomationCentre.tsx`, migration 0614): a read-and-create view over alert rules with templates, a run log (`alert_rule_runs`) and no rule editor of its own. Notification actions only. Admin only (`adminOnly` section).
- #1057 (open): `automation-action.ts` (event, rule, clause, action adapter with `validate`, `plan`, `apply`, log entry) and `automation-runner.ts` (`runRules`, clause evaluation, `dryRun` that calls `plan` only, at most 20 effects per event, a failing effect is logged and never fails the save). Its doc fixes the model: rules extend `alert_rules`, log `automation_rule_runs`, events queued from the outbound event row and run by the hourly tick, adapters run as a system actor with no extra rights, `create_task` opens an Issues-register record.

## Scope of this screen
1. Page: Settings > Alerts > Automation builder, next to the existing Automation page (the existing page stays as is until the builder covers it; then its templates become the builder's starting points). Admin only: the section uses `adminOnly`, and the API checks System Admin on every call, as the runs list does.
2. Off by default: a guarded setting `automation.builder_enabled` (default false, same guarded-setting pattern, reason and If-Match, audit). While false the page shows only an explanation and the switch, the API refuses writes of builder rules with 409 `feature_off`, and the hourly tick skips them. Existing alert rules are unaffected either way.
3. Editor (the layout #1057 describes): When (register, event: created, state_changed, field_changed, idle), Only if (clause rows over the register's own fields, operators as in `AutomationClause`), Then (action rows with the form of each adapter). Rule list with an on/off switch per rule and the last run.
4. Test button: calls the dry-run seam (`runRules` with `dryRun: true`) on the last 20 matching records of the register and shows the sentence of each planned effect; nothing is written; the dry runs are logged and marked.
5. Log tab: `automation_rule_runs` filtered by rule or record, dry runs marked, 90-day keep (a Setting), as #1057 specifies.
6. Actions available at first: only those whose adapters are merged (#1057 lists notify, set_field, propose_version, create_task and what each waits for). The editor lists an action only when its adapter is registered, so the screen never offers what cannot run. No action changes permissions, roles or approval states.
7. Limits: 20 effects per event (from the runner), a cap on rules per register and on clauses per rule (Settings, to set), and the hourly latency is shown on the page. A rule that must act inside the save belongs in the link triggers, not here.

## Tests (when built)
Feature off: writes refused, tick skips. Admin only: a non-admin gets 403 and sees no menu entry. Dry run writes nothing and matches what a live run applies (same adapter `plan`). A failing adapter does not block the others. EN and AR labels, empty states, and the editor round trip.

## Not covered
No new rule engine, no AFTER trigger on records, no rights, roles, grants or approval actions, no external call, no AI. Not before #1057 (and the adapter PRs it names) merge.

## Open questions for the owner
1. Caps: rules per register and clauses per rule.
2. Who may see the Log tab besides System Admin (nobody, or a read-only delegate)?
3. Retire the existing Automation page when the builder is on, or keep both?

Connections to update when built: openapi Versions line, relations map, HANDOVER, EN/AR keys, db/sql mirror, a changelog fragment, data reset plan for any new table (KEEP config, log delete class as #1057 states).
