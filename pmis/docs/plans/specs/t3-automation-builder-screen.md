# Automation rule builder screen: switch, caps and log keep time (T3)

Migration 1778 (mirror `db/sql/1778_automation_builder_gate.sql`), contract 0.15.1778. Built on the branch of #1272 (adapters, rule storage, editor, run log; migrations 1169 and 1170) with main merged. Design inputs: `docs/plans/2026-11-29-automation-rule-builder.md` and the spec of #1473. This doc is written before the code and the code follows it.

## What already exists on the #1272 branch (reused, not rebuilt)
Settings > Workflow > Automation rules (`AutomationRules.tsx`): When (register, event created / field changed / state changed), Only if (clause rows over the register's fields), Then (notify, set a field, propose a version), a Test button (dry run over up to 200 current records, full dry run of the first 20, nothing written), enable switch per rule, reason and audit on every change, and a Log tab per rule with dry runs marked. System Admin only on every call. The actions call the existing alert-rule, close-fills and link-trigger mechanisms through the adapters. No new engine.

## What this change adds
1. Off by default. Settings row `automation.builder` (data only) with `enabled` false. `GET` and `PUT /settings/automation-builder` (System Admin, reason, audit). While off: the screen shows only the explanation and the switch; `POST`/`PUT /settings/automation-rules` and the preview answer 409 `conflict`; `automation_rules_for` returns no rules, so nothing runs on a record save. List, log and delete stay available. Existing alert rules are not touched either way.
2. Caps in the same setting: rules per register (default 50) and clauses per rule (default 10), enforced by `automation_rule_save` and by the screen. The old flat cap of 200 rules is replaced by the per-register cap.
3. Log keep time: `log_keep_days` (default 90). `automation_rule_log_json` shows only that window; older rows stay in the table: the run log is immutable audit, so there is no purge function and no DELETE grant on `automation_rule_log`; the keep time only limits what the reader shows.
4. Log tab: System Admin only, as before (`calc_require_admin` in the log function, 403 from the service). Nobody else sees it.
5. Both pages kept: the existing Automation page (Alerts > Automation) is not changed.

## Not covered
No new rule engine, no new table, no new permission key, role, RLS or grant on a table other than DELETE on `automation_rule_log` for the definer role (needed by the purge). No `idle` event, no `create_task` adapter (open decision in the plan doc), no action on permissions, roles or approval states, no external call.

## Functions (EXECUTE to pmis_definer and pmis_app, revoked from PUBLIC; `automation_builder_cfg` to pmis_definer only)
`automation_builder_state`, `automation_builder_set`, `automation_builder_on`, `automation_builder_int`; redefined: `automation_rule_save`, `automation_rules_for`, `automation_rule_log_json`.

## Tests
API (fake database): non-admin refused; save and preview refused with 409 `conflict` while off; builder set validates ranges and needs a reason; the log read purges. Web: off by default shows only the switch and defaults 50 / 10 / 90, switching on with a reason shows the editor, the rest of the editor round trip. SQL is covered by CI.
