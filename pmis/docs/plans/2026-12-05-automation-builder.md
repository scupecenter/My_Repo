# Plan: automation builder (I-1, G-C10), stages 1 to 3 as far as safe

Spec: `docs/specs/i1-automation-builder.md`. Migration 8024 (the registry gave 8024+ as free; the spec's 4200 range is not used). Contract 0.15.8024.

## Built
- Tables `automation_rules` and `automation_fires` (RLS, select all, write only seeding), the admin writer `admin_automation_rule_save` (System Admin, reason, If-Match, audit), `automation_rule_preview`, `automation_rule_log`, `automation_rules_run` (daily job step), `record_automations_json` (invoker, so it follows the caller's rights).
- Triggers: state reached, version created, date reached, record idle, weekly status missing. Action: notify (in-app, EN/AR template, kind `alert_rule`, mail stays opt-in). Audiences: system admin, module, entry holders, ball holder, group.
- Four starter rules (late approval, idle entry, returned, weekly status), seeded OFF.
- Settings > Automations list and form, the read-through of alert rules and link triggers, the record Automations tab.
- Data reset: automation_rules KEEP, automation_fires LOG.

## Not built, with the reason
1. PM draft action: `pm.schedules` needs a person to press "Create draft". An automatic draft would be a new behaviour on the PM side. Owner decision.
2. HLC and GECOL date-copy proposals as starters: link triggers are declared per register link and only propose. They are listed read-through and edited on their own screen. A starter row needs the owner to name the links.
3. "Field equals" conditions are limited to text fields, with eq and in.

## Notes
Starter rules do nothing until the owner switches them on. Switching a rule on arms it: state and version triggers look only at changes after that moment, so there is no flood of old records.
