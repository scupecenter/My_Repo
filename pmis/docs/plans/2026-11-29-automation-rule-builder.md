# Automation rule builder (decision 4, item 3)

Owner decision (2026-11-29): a rule builder in Settings, "when X then notify / set a field / create a task / propose a version", with a dry run and a log, built
on the alert rules (#575), the cross-module link triggers (#652), the close-fills-links rules (#654) and the personal alert rules (#766). No new engine.

## What this PR contains

The seam, three concrete adapters, rule storage, register-save hooks, Settings API and bilingual Settings editor:

- `apps/api/src/automation/automation-action.ts`: the types. An event (what happened to a record), a rule (register, event kind, clauses, actions), an action adapter
  (`validate`, `plan`, `apply`) and the log entry.
- `apps/api/src/automation/automation-runner.ts`: evaluates the clauses, runs the actions, and does the dry run. A dry run calls `plan` only, so it shows the same effects
  a live run would apply. A failing effect is logged and never fails the save. At most 20 effects per event.
- Tests with fake adapters. It imports nothing from the unmerged branches.

## Data model (migration 1170, built)

- The rules are their own table `automation_rules` (code, name, enabled, register_key, `on_kind` created/state_changed/field_changed, `when_clauses`,
  `actions`, version, audit), not an extension of `alert_rules`: the alert rules are per-person notices with their own audiences and templates, and mixing
  the two would widen what an admin edit touches. Edited only by `automation_rule_save` / `automation_rule_delete` (System Admin, reason, audit, version
  conflict, at most 200 rules). KEEP in the data reset plan (configuration).
- The log is `automation_rule_log` (rule, record, dry run flag, matched, effects as json, actor, time), written only by `automation_log_write`; a dry run is
  logged by a System Admin only. Append-only like `job_runs` (LOG in the data reset plan).
- Evaluation point: a rule fires INSIDE the request of the person who saves the record (create, update, transition of RegistersService), under that person's
  own rights and region; the action functions of 1169 check both, so a rule never reaches further than the saver, never acts on behalf of anyone, and a rule
  never fails the save that triggered it (a failing effect is logged, the run itself is isolated by savepoints). No AFTER trigger, so the save cost stays
  under the cap of docs/ops/trigger-load.md (one indexed read of the enabled rules per save when none apply). The `idle` kind stays out of the editor: a
  timer or job may only notify, and needs its own approval.
- The preview is `automation_preview_records` (up to 200 current records, System Admin) plus the same runner in dry run: "would fire for N records", the
  first 20 matches get the full dry run and, for a saved rule, a logged dry-run entry.

## Actions and what they call

| Action | Calls | Needs |
|---|---|---|
| notify | the alert rule notify function (#575), recipients by the existing closed audience | merge of #575 |
| set_field | the close-fills and derive rules code (#654, p4c derive rules), through the normal record edit path so audit, locks and permissions apply | merge of #654 |
| propose_version | the link trigger that proposes a new version (#652) | merge of #652 |
| create_task | see below | decision |

Every adapter runs as the signed-in saving user with no extra rights: it can only do what the same rule type can already do today. Rules never change permissions, roles or
approval states (a standing house rule), and the builder offers no such action.

### create_task

Workflow tasks are instances of the workflow definition per site; there is no service that creates a free task. The editor's `createTask` creates a task in the
workflow definition, not an instance. Options that reuse existing code:
1. Task source rules (migration 0770): the action links the record to the matching workflow task so the record gives it its date. No new task is created.
2. Open a record in the Issues register (it has its own owner, due date and state flow) with a title template. This is the "do this" item people mean.
Recommendation: 2 for "create a task", and 1 stays as the existing Task source rules screen.

## Settings screen

Settings > Workflow > Automation rules. A list of rules with an on/off switch and the last run. The editor reads left to right: When (register, event), Only if (clause
rows from the register's own fields), Then (action rows; each shows the form of its adapter). A Test button checks up to 200 latest records and runs the dry run on the first 20 matches and shows the
sentence each effect would produce; no action is applied, and a saved rule gets dry-run log entries. The Log tab shows the runs, filtered by rule or record, with dry runs marked. Arabic and English like every screen.

## Rollout (decRC-1)

Applies to every register (the rule names the register). The existing alert rules and task source rules keep working unchanged. The notify, set_field and propose_version adapters are built on the branch that carries #652, #654 and #766 (migration 1169, `automation-adapters.ts`). Migration 1170 adds the rule table, run log and hooks on create, update and transition. Settings > Workflow > Automation rules provides the editor, test and log. The existing alerts keep their scheduled notification path.

## The create_task action

Workflow tasks exist only as per-site workflow instances. The separate create_task adapter is intended to open a record in the Issues register instead, and is not implemented or offered in this three-adapter delivery. This is one adapter behind the action seam: if the owner later wants a different target, only that adapter changes, and the rules that use it do not.

## The adapters (migration 1169)

Each adapter calls one function that does for ONE record what the existing mechanism does for many, so the builder adds no new way to write.

| Action | Function | Existing mechanism | What it will never do |
|---|---|---|---|
| notify | `automation_notify(record, recipient, title, text)` | personal alert rules (0838) | Notify anyone but the creator or the person holding the ball of the record. Text is 1 to 120 and 1 to 500 characters. The insert goes through the personal notification preferences. |
| set_field | `automation_set_field(record, field, value)` | close-fills rules (0772) | Overwrite a value, write a derived field, or write a record that is not in entry. Audited. |
| propose_version | `automation_propose_version(trigger, record)` | link triggers (0629) | Write the target record. It writes the proposal and tells the entry holders; a holder makes the new version. |

All three need a signed-in caller who sees the region of the record. `create_task` is outside these three adapters and is not offered by this editor. Its separate adapter must use the ordinary Issues-register create door; no workflow definition is edited. The dry run calls none of them. A failing effect is logged and the next one still runs.

Order of merge: #652, #654 and #766 first. The branch of this change contains them (merged, two conflicts in HANDOVER and jobs.service resolved by keeping both sides, and the contract schemas of #766 repaired), so its own diff shows them until they merge.


## Delivery checks (1170 / 0.15.9595)

- The editor offers notify, set_field and propose_version with a field catalogue, register/event, AND conditions, action rows, reason, enable/disable, a test and per-rule log with record filtering. Every label has EN and AR wording.
- The effects and the complete run have savepoints. A failed effect does not poison the transaction; a failed log rolls back the run, not the user's save. Preparation failures also roll back to their savepoint.
- set_field uses reg_save_record, not a direct UPDATE: holder, edit grants, column locks, list/type validation, audit, versions and downstream recalculations remain the ordinary edit path. Entry drafts do not have is_current set, so entry state, not the approved-version flag, is the gate.
- Rules with history are retired rather than cascade-deleting their journal. Rules without history can be removed. The immutable audit still records the operation.
- The preview uses the latest non-voided version of each entity, including entry drafts. Current snapshots cannot reconstruct a prior change; changed clauses are not guessed in the preview. The screen states this limit and the 200/20 sample caps.
- Tests run: API type check; pure automation adapter/runner/service tests; editor create/reason/default-off/test/dry-log/retirement test; real route coverage; local-sign-in ordered route list. API SQL integration, reset execution, full web type check and end-to-end CI remain required. English and Arabic screenshots inspected locally.
