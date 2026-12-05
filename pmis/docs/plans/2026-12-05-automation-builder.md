# Plan: automation builder (I-1, G-C10), stages 1 to 3 as far as safe

Spec: `docs/specs/i1-automation-builder.md`. Migration 8026 (the registry gave 8026+ as free; the spec's 4200 range is not used). Contract 0.15.8026.

## Built
- Tables `automation_rules` and `automation_fires` (RLS, select all, write only seeding), the admin writer `admin_automation_rule_save` (System Admin, reason, If-Match, audit), `automation_rule_preview`, `automation_rule_log`, `automation_rules_run` (daily job step), `record_automations_json` (invoker, so it follows the caller's rights).
- Triggers: state reached, version created, date reached, record idle, weekly status missing. Action: notify (in-app, EN/AR template, kind `alert_rule`, mail stays opt-in). Audiences: system admin, module, entry holders, ball holder, group.
- Four starter rules (late approval, idle entry, returned, weekly status), seeded OFF.
- Settings > Automations list and form, the read-through of alert rules and link triggers, the record Automations tab.
- Data reset: automation_rules KEEP, automation_fires LOG.

## Not built, with the reason
1. HLC and GECOL date-copy starters: covered by #2075 (migration 4380), which seeds the link triggers hlc.procurement_record_id (hlc_approval_date to procurement.hlc_approval_date) and gecol.procurement_record_id (installation_finish to procurement.actual_end), enabled by the owner decision of 2026-12-05 and configurable on the link triggers screen. Not seeded again here (the table is unique per link and target field).
2. "Field equals" conditions are limited to text fields, with eq and in.

## Notes
Starter rules do nothing until the owner switches them on. Switching a rule on arms it: state and version triggers look only at changes after that moment, so there is no flood of old records.

## Added in migration 8028: the PM draft action
A rule's action is `notify` or `pm_draft`. A pm_draft rule names a PM schedule (the template: register, record type, data) and a person (`create_as`). When its trigger hits a record, the daily step (`automation_pm_drafts_run`) creates one entry draft from the template for that record's site, as that person, through `reg_save_record`. Rights, region rules, the entry-holder rule and field rules apply unchanged; the draft goes through review and approval; nothing existing is changed. The schedule's own timer (4234) is untouched. The rule must watch one register other than the schedule's (a rule never fires on its own drafts), has no audience or texts, and its action cannot change later. A failure is one audit row (`automation_pm_draft_failed`) and the run goes on. Carries #3095 (4234) because the schedules it uses come from there.
Safeguards (auditor round): a pm_draft rule cannot watch a register an enabled pm_draft rule creates in (no chains or rings); at run time a rule whose register equals the schedule's, or whose creator is no longer an active user, is skipped and audited; at most 50 drafts per rule and run; every created draft has an audit row (`automation_pm_draft_created`: rule, creator, new record, source record). A failed attempt removes its fire row, so the next daily run retries that record. A record that keeps failing is audited again each day, and at most 200 records are tried per rule and run.
Grant (reported to the owner side): migration 8028 adds `GRANT DELETE ON public.automation_fires TO pmis_definer` (definer only, not pmis_app; pmis_reset_owner unchanged), because a failed attempt removes its fire row. It is the only table grant in 8028.
