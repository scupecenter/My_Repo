# Triggers as the automation backbone: today, gaps, design (read-only, proposals)
Main a2fa966cf. [V] read in code or migrations, [?] not proven. N = needs a new table, column, role, RLS or permission key (comes back to Ahmed). Nothing here is built or switched on.

## 1. Is there a trigger system or tool today?
Partly. There is no single registry or one screen to define "if X, then Y". There are 8 separate engines, each with its own Settings screen, table and audit [V]:
1. Task source rules (769, Settings): record submitted or approved links or completes an OPEN task. Condition: field equals or is one of. Action: task link and date only.
2. Link fills (771, Settings, empty): on approval copy a field into the empty field of a linked record in entry.
3. Link triggers (628, Settings, none): daily; approved record vs linked target; writes a proposal and notifies the target row's entry holders. Never writes a record.
4. Alert rules (16 kinds, Settings): daily; notice only.
5. Expiry radar (359, 1450, Settings): date window; notice only.
6. Notification policy (1097): the delivery layer for every notice (kind, user prefs, digests, mail, outbound).
7. Outbound integrations: record events to webhook or email.
8. Hard-coded row triggers (14 on register_records, 25 on task_instances): `zz_p4a_feed`, `z_fa_after` and others. Not editable; one migration per change; budget 49 of 50.
Also the workflow itself: task predecessors and gates open the next task when a task is approved (`task_predecessors`, `gate_eval`, 016/051) [V]. This is the real "milestone done opens the next phase" mechanism and it is configured in the Workflow editor (095), not in the trigger engines.
There is a read-only inventory script (`scripts/trigger-inventory.mjs`) and `job_registry` (job list) but no rule registry [V].

## 2. Chains that exist today (event, then what opens) [V]
| Chain | Event | Opens | Source |
|---|---|---|---|
| Procurement with field work to mobilization | Procurement approved at L2 (scope with field work) | one DRAFT booking (if vehicle required) and one DRAFT advance per member, notice to the entry holders; MOB-1, MOB-2, MOB-5 dates from ready_date | 075 `fa_new_draft`, hard-coded |
| Field-trip request | request letter approved | draft booking and draft advance in one transaction | 824 |
| Booking or advance approved | approval | vehicle reservation (overlap refused), advance state, field-trip notices | `z_fa_after` |
| Procurement optical_fiber approved | approval | optical_fiber entry holders told; optical_fiber row derives pr_no and approval date from the order | 173, folded in 1369 |
| Record submitted or task opened | insert in entry or state to open | the document slots of that record or task (mandatory flag per document type) | `doc_record_opened` (046), `doc_task_opened` (037) |
| Task approved | approval | next tasks open through predecessors and gates; milestones recalculate | calc and `z_site_ms_*`, gates |
| Approved change control, issue, risk, readiness, acquisition, RF design, as-built | final approval | typed feed rows; closes A3, D17, Z1 task sources | `zz_p4a_feed` (061) |
| Expiry or SLA date | daily job | notice only | radar, alert rules, `sla_escalation` |
| Approved record with a link | daily | proposal plus notice | link triggers |
Plan, assignment, vehicle, handover: Procurement (assignment) to booking (vehicle) to advance exists. Daily plan has no event in or out (rows link to document slots and companies only) [V]. Handover (readiness_handover) is fed by approval (061) but opens nothing after it [V].

## 3. Gaps: an event should open an action and nothing does [V]
1. Nothing fires on void, reject or cancel of a record.
2. A hard-coded draft-opener exists only for Procurement (fa_new_draft). No rule can say "when register A is approved, open a prefilled draft in register B".
3. A task source rule can link or complete a task but cannot OPEN one or hand it to a person. Opening comes only from the workflow predecessors.
4. A notice never carries an action: link triggers and alert rules only tell; the person must start the work.
5. No event from a daily plan row, an assignment, a handover step or a document approval.
6. No absence, capacity or slot-expiry event.
7. No inbound event (grid_power, optical_fiber, ERP, email).
8. Rules cannot read through a link (no lookup column).
9. No static view of a chain: nobody can see "if A is approved, then B opens, then C" before enabling a rule.
10. No settings-reference check: a rule naming a hidden field fails silently.

## 4. Design: event, then notify plus action, then the next event
One rule shape, reusing what exists. A rule = event + condition + action(s), stored per register link or per register.
- Events (all detectable today): record approved (register, optional field condition), record voided or rejected (new), task approved or opened (task code), date reached (radar window), record submitted.
- Actions, always draft-only, always together with a notice through the notification policy (a rule with no action is not allowed; a rule with no notice is allowed only if the action is visible to the same people):
  a. open_draft: create a DRAFT in another register, prefilled from the source (generalizes `fa_new_draft`; target stays in entry; the entry holders of its Matrix row are told).
  b. open_task: move an existing site task from not-open to open for its assignee and notify (reuses task source rule linking; never reopens, never re-dates an approved task).
  c. require_upload: the opened draft or task carries its mandatory document slots (already automatic from document types: no new mechanism, only configuration of document types and placements).
  d. fill_field: the existing link fill (empty targets in entry only).
- Chaining: the action's result is itself an event. A draft opened by a rule is approved by a person, and that approval is the next event. A chain therefore advances only through human approvals; there is no unattended cascade.
- Loop guards: (1) targets are always entry drafts, never approved records; (2) one idempotency key per rule, source record and target register, so re-approval never opens a second draft (as in 075); (3) at save, a static cycle check over the register-to-register edges refuses a rule that closes a loop; (4) a chain depth of 3 per source record, counted in the journal; (5) a daily cap per rule; (6) every rule off by default, enabled one at a time with reason and audit; (7) a dry run (preview) lists what would open for today's data and writes nothing.
- Visibility: a read-only "chain view" in Settings that draws register to register and task to task edges from all engines (this is gap 9, and reuses the relations map style).

## 5. Where to store it (decision for Ahmed, because it is N)
- Option A, no new table: extend the existing `link_triggers` (628) and its journal `link_trigger_proposals` with an `action_kind`, `event_kind` and `params` jsonb. These are new COLUMNS on an existing config table (the table keeps its RLS and definer-only writes). Runs in the daily job, and event-driven through a branch folded into the existing approval trigger functions (no new row trigger; budget stays 49 of 50). Limit: the rule must be attached to a declared link or to a register; one-to-one only.
- Option B, one new `automation_rules` table: cleaner, supports chains of any shape, one screen. Needs a new table with RLS and definer-only writes (Ahmed's yes).
Recommendation: A first. It satisfies Q6 (void, reject events, notify plus open_draft) and Q7 (open_draft) with no new table, and the chain view adds the registry. Move to B only if A's limits bite.

## 6. What I can build now under the standing approval, and what waits
- Needs no new table, role, RLS, key or security change, but does add columns to an existing config table: Option A. I read "no new table" as allowing columns; please confirm, because it is a schema change on `link_triggers`.
- Q7 (open_draft) and Q6 (target state changed plus an action) both ride on Option A. I have not started them: the SQL is written in place on live function text and I cannot run it here (no Postgres; I tried a local server: PG16 lacks btree_gist, PG14 lacks security_invoker). CI would be the first execution. Recommend building with that risk stated, as one PR per item, each rule off.
- The chain view (read only, no migration) and the settings-reference check are safe now and need no table or key.

## 7. Answers to Ahmed's three questions (23:19)
1. Is there a trigger SYSTEM in Sham PMIS? No. There is no single named mechanism. There are 8 separate engines (section 1), each with its own table, Settings screen and audit, plus 39 hard-coded row triggers. The nearest thing to a backbone is the workflow (predecessors and gates) for tasks, and the notification policy for delivery.
2. Tools and UI that exist: Settings screens for task source rules, link fills, link triggers (with a dry-run preview), alert rules, expiry radar, notification policy, outbound destinations; the Workflow editor (095) for predecessors and gates; the job registry (list of jobs); `scripts/trigger-inventory.mjs` and `docs/ops/trigger-budget.json` (a count cap for row triggers). Missing: one screen listing all rules, a chain view, a run history for rule firings across engines.
3. Public platforms compared (public documentation only; sources below):
| Platform | Rule shape | Actions | Safety limits | Source |
|---|---|---|---|---|
| Jira automation | trigger, conditions, branches, actions; triggers listen to events such as field value changed, scheduled | create sub-tasks, edit, transition, notify, lookup; branches over related items | 65 steps per flow (500 advanced); loop detection stops a flow that triggers itself 10 times in quick succession; 5,000 associated items per flow; 999 items per scheduled search; 50 sub-tasks per action; one concurrent run of a scheduled flow; 60 min processing per 12 h | support.atlassian.com/cloud-automation/docs/automation-service-limits/ and .../jira-automation-triggers/ |
| monday.com | recipe: trigger, optional condition, action(s); built from a board column or board event | one or more actions, each action counts toward plan usage | usage counted per action | support.monday.com/hc/en-us/articles/360012254440-Build-your-own-custom-automation |
| ClickUp | one trigger, up to 15 conditions (Business and above), up to 6 actions per automation | actions per plan; webhooks on higher plans | active automations and monthly actions capped per plan (for example Free 5 automations and 100 actions; Business unlimited automations and 10,000 actions); over the cap, automations pause for the month; usage history kept 1 day to 6 months by plan | help.clickup.com/hc/en-us/articles/23477062949911-Automations-feature-availability-and-limits |
| Procore Workflows | an approval path of steps: response step (responsible group, days to complete, item status, emails), condition step (When/Then, for example amount above a limit routes to another approver), end steps (successful or unsuccessful) | status change, email to assignee and groups; Zapier connector for outside actions | steps are sequential approval paths, not free-form triggers | support.procore.com/faq/what-are-the-different-types-of-steps-in-a-workflow and .../integrations/zapier/tutorials |
| Linear | public docs read: sub-issues to split work, GitHub links on pull requests and commits | not verified for rule building | not verified | linear.app/docs/parent-and-sub-issues, linear.app/docs/github (the workflow automation pages were not read; do not rely on this row) |
| Huawei ISDP | digital field service platform: "operation process in 2 minutes", intelligent scheduling and dispatch engine, device engine | public page gives marketing claims only | not published | e.huawei.com/en/solutions/services/software-service/isdp (no public rule documentation found; cannot compare rule design) |
What this tells us:
- Every platform has ONE rule shape (trigger, condition, actions) and ONE place to see all rules. Sham PMIS has the parts but not the single place.
- The platforms that run unattended (Jira, ClickUp) all publish hard limits: step caps, loop detection, per-run item caps, usage caps, one concurrent scheduled run. These map to my guards in section 4 (depth 3, daily cap, idempotency key, dry run). Add: a per-rule run cap per day and a per-run item cap (for example 100 records per scheduled run), and a visible run history.
- Procore-style workflows match what Sham PMIS's approval levels and gates already do (approval path with conditions). The gap there is the condition on amount or field in the path, not the engine.
- Construction and field-service platforms (Procore, ISDP) centre on the approval path and scheduling; the open-follow-on-work pattern Ahmed wants is closest to Jira's "when transitioned, create sub-tasks" and monday's "when status changes, create item".
