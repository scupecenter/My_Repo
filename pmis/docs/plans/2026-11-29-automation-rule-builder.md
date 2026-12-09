# Automation rule builder (decision 4, item 3)

Owner decision (2026-11-29): a rule builder in Settings, "when X then notify / set a field / create a task / propose a version", with a dry run and a log, built
on the alert rules (#575), the cross-module link triggers (#652), the close-fills-links rules (#654) and the personal alert rules (#766). No new engine.

## What this PR contains

Only the seam, so it can merge before the four PRs above:

- `apps/api/src/automation/automation-action.ts`: the types. An event (what happened to a record), a rule (register, event kind, clauses, actions), an action adapter
  (`validate`, `plan`, `apply`) and the log entry.
- `apps/api/src/automation/automation-runner.ts`: evaluates the clauses, runs the actions, and does the dry run. A dry run calls `plan` only, so it shows the same effects
  a live run would apply. A failing effect is logged and never fails the save. At most 20 effects per event.
- Tests with fake adapters. It imports nothing from the unmerged branches.

## Data model (next PR, after #575 #652 #654 #766 merge)

- Rules extend the existing `alert_rules` table of #575 rather than add a second store: `register_key`, `on` (created, state_changed, field_changed, idle), `when`
  (the clause list) and `actions` (the action list, each `{kind, params}`), with the existing code, enabled, version, audit and bilingual template columns. The two
  kinds that exist today (`weekly_status_missing`, `record_idle`) stay and read as rules with one notify action.
- The log is `automation_rule_runs` (rule, record, dry run flag, matched, effects as json, time). Keep 90 days (a Setting). KEEP in the data reset plan, like alert_rule_fires.
- Evaluation point: an AFTER trigger would add to the save cost that docs/ops/trigger-load.md caps, so events are queued from the existing outbound event row (the
  record event webhooks, 0860) and run by the hourly tick. One tick per hour is the latency a rule gets; a rule that must act inside the save belongs in the
  existing link triggers, not here.

## Actions and what they call

| Action | Calls | Needs |
|---|---|---|
| notify | the alert rule notify function (#575), recipients by the existing closed audience | merge of #575 |
| set_field | the close-fills and derive rules code (#654, p4c derive rules), through the normal record edit path so audit, locks and permissions apply | merge of #654 |
| propose_version | the link trigger that proposes a new version (#652) | merge of #652 |
| create_task | see below | decision |

Every adapter runs as a system actor with no extra rights: it can only do what the same rule type can already do today. Rules never change permissions, roles or
approval states (CLAUDE.md rule), and the builder offers no such action.

### create_task

Workflow tasks are instances of the workflow definition per site; there is no service that creates a free task. The editor's `createTask` creates a task in the
workflow definition, not an instance. Options that reuse existing code:
1. Task source rules (migration 0770): the action links the record to the matching workflow task so the record gives it its date. No new task is created.
2. Open a record in the Issues register (it has its own owner, due date and state flow) with a title template. This is the "do this" item people mean.
Recommendation: 2 for "create a task", and 1 stays as the existing Task source rules screen.

## Settings screen

Settings > Automation (next to Alert rules). A list of rules with an on/off switch and the last run. The editor reads left to right: When (register, event), Only if (clause
rows from the register's own fields), Then (action rows; each shows the form of its adapter). A Test button runs the dry run on the last 20 matching records and shows the
sentence each effect would produce; nothing is written. The Log tab shows the runs, filtered by rule or record, with dry runs marked. Arabic and English like every screen.

## Rollout (decRC-1)

Applies to every register (the rule names the register). The existing alert rules and task source rules keep working unchanged. Not covered until their PRs merge:
the notify, set_field and propose_version adapters. Follow-ups, built after the merges: the adapters, the table and tick, the Settings screen.

## The create_task action

Workflow tasks exist only as per-site workflow instances, so the create_task action opens a record in the Issues register instead. This is one adapter behind the action seam: if the owner later wants a different target, only that adapter changes, and the rules that use it do not.
