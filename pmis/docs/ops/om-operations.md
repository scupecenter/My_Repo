# O&M operations (999724, carrier 5/8)

Faults, PM/CM/EM work, dispatch, SLA P1–P4, PM plans/job templates with
first dues, skills, safety, runbooks, and NOC/alarm/ticket/on-call evidence —
over the existing `corrective_work_orders` register, never a parallel system.
The register record owns approval, audit, region scope and Matrix
permissions; `om_tickets` is only its operational envelope (SLA clock,
dispatch, documented pauses) linked 1:1 by `work_order_record_id`.

## SLA formulas (one definition in TS rules and SQL doors)

- `paused_seconds = closed pauses + open pause up to now`
- `effective_minutes = ((end - opened_at) - paused_seconds) / 60`
- `response_due_at = opened_at + response_minutes[P] + paused_seconds`
- `resolution_due_at = opened_at + resolution_minutes[P] + paused_seconds`
- `BREACHED` when effective minutes exceed the target while the milestone is
  unmet; stamped once (`breached_at`) and emitted once through the existing
  `automation_event_outbox` (source `om_operations`, event `sla_breached`,
  dedupe `om-operations:sla-breached:<ticket_id>`).
- A pause counts only documented: an allowed reason code from Settings
  `om.operations.pause_reasons` plus a note of 10+ characters. Undocumented
  pauses are refused, never silently ignored.
- Defaults: response P1 30 / P2 60 / P3 240 / P4 480 minutes; resolution
  P1 240 / P2 480 / P3 1440 / P4 4320 minutes; AT_RISK at 80%.

## Dispatch gate

Dispatch requires the assignee to hold every required skill unexpired, a
valid safety certificate when the job names safety checks, and runbook
acknowledgement when the job carries a runbook (each switchable in Settings,
all on by default). Every dispatch writes `om_dispatches` evidence.

## PM plans and first dues

A plan carries its job template (title, priority, skills, safety, runbook),
`interval_days` and `first_due_at`. The first due is generated as-is inside
the `pm_lead_days` window; each occurrence advances the cadence from the due
it satisfied (`next_due_at = due + interval_days`), recorded in `om_pm_dues`
(unique per plan+due, so generation never double-creates).

## Scope, security, AI

Door tables with FORCE RLS and a `pmis_definer`-only policy; no application
grant. Every door checks the session actor, the `corrective_work_orders`
grant and region custody scope; project/site are carried on every row. No
tenant column. Settings `om.operations` is off by default; activation is a
Settings change only. AI `can_execute=false` is hard: no door here is an AI
execution path, a person dispatches/pauses/resolves (mandatory HITL).

API: `GET /om/operations/board`, `POST /om/operations/faults`,
`POST /om/operations/tickets/{id}/transition`, `POST /om/operations/sla/sweep`,
`POST /om/operations/pm-plans`, `POST /om/operations/pm-plans/{id}/generate`,
`POST /om/operations/noc-events`, `POST /om/operations/oncall-shifts`,
`POST /om/operations/oncall-shifts/{id}/ack`, `POST /om/operations/runbooks`,
`POST /om/operations/skills`. Web: `/om/operations`.
