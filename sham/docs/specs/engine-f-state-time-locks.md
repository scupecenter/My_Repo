# Engine F — state/approval + time/scheduler/calendar/locks (migration 9920, contract 0.15.9920)

One engine per concern, bottom-up. Upper layers (PMO gates, funding, contracts,
allocation, storage, CCB, mobile, Connect) are consumers; they never own a
parallel decision/tick/calendar/lock store.

## State + approval
- Quorum tables `approval_quorum_policies` / `approval_quorum_votes` already
  exist on main (9120, ex-#3425 merged); 9920 asserts them, never re-creates.
- One decision record `approval_decisions` + `approval_stage_defs`, written by
  `zz_approval_engine` triggers only while `approvals.engine` is ON (OFF by
  default). Registered areas: workflow_task, register_record, snag,
  snag_evidence, document_slot, site_draft, form_template, data_reset,
  access_request, delay_period, structure_proposal, import_intake,
  import_batch, email_change, phone_change, pmo_stage_gate, funding,
  contract_amendment, allocation, storage_driver, change_control,
  admin_override (bypass, logged only).
- Consumer carriers whose decision table merges later attach in their own
  migration: `SELECT approval_engine_attach('<area>');` (idempotent, returns
  false until table+state column exist). Stage-gate state is a view over
  decisions, not a parallel store.
- Quorum hook: `wf_quorum_policy` / `wf_quorum_cast` splice into
  `wf_complete_hw` / `wf_reject` (ex-#3528). With quorum OFF or no matching
  policy, levels run exactly as before. Votes immutable, one per voter/round,
  eligible list or System Admin, reason required when configured.
- One inbox `GET /approval-engine/inbox`: tasks waiting on the caller as
  holder or quorum-eligible-not-yet-voted, plus site-creation drafts and (for
  a System Admin) PMO decisions awaiting a decision — a contract amendment in
  `draft` is not awaiting one. One order (oldest waiting first) and one limit
  over every source. Delegation/stand-in is resolved by
  the existing delegation engine (`app_actor`, region filter); this layer
  widens nothing. Requester-cannot-decide-own stays in each area's decision
  function and is recorded, not bypassed.
- Escalation `approval_escalation_tick(p_now)` (scheduler code
  `approval_escalation`): waiting >= `escalate_workdays` (editable 1-365 in
  Settings, default 3, cal_* working days counted to `p_now` in
  Africa/Tripoli) notifies the holder once per task per day, kind
  `approval_escalation` in the notifications catalogue (ord 73; a missing
  catalogue anchor fails the migration). OFF unless the engine is ON.
- API: `GET /approval-engine` (settings view; the state carries the
  separation-of-duties configuration), `PUT /approval-engine` (switch,
  `escalate_workdays`, stages incl. `register_key`, separation of duties —
  unknown/duplicate scopes refused), `GET /approval-engine/decisions`
  (approvals view, region-filtered), `GET /approval-engine/inbox`,
  `POST /approval-engine/escalation-tick` (settings admin + step-up).
  Separation-of-duties decision bodies accept `break_glass_reason`; the
  creator/submitter without an allowed break-glass reason and step-up
  answers 403 `self_approval_forbidden`.
  Settings write: all-regions settings admin + reason + step-up + If-Match,
  one audit row `approval_engine_update`.

## Time / scheduler / calendar
- `cal_*` (0017) is the calendar truth. Consumer surface:
  `cal_due_date(start, workdays)`, `cal_overdue_workdays(due, today)`,
  `time_is_working(at, days, start, end, tz)` — day-of-week/holiday math
  lives in the engine only. Inline weekend/holiday math in a consumer is a
  violation (see handoffs).
- Scheduler registry is `job_registry` + `jobs/job-gate.ts`
  `JOB_REGISTRY_CODES`. 9920 registers once: `task_due`, `pmo_ticks`,
  `client_setup_overdue`, `pmo_report_schedules`, `ext_sync`, `jira_sync`,
  `approval_escalation`. Consumer carriers drop their own seed/code hunk and
  keep only their tick body calling `jobEnabled('<code>')` / `gated(...)`.
  A missing registry row means ON (safety loops never silently stop).

## Locks
- `entity_locks` / `entity_column_locks` are the only stores. Record kinds
  extend in #3922, column kinds in #3986 (that order); no new lock table,
  no second settings key in this package.
- Consumer surface: `entity_lock_state(kind, id)` (read) and
  `entity_lock_guard(kind, id)` (raises `register_locked`, System Admin
  exempt via `ent_lock_check`).
- One ETag convention everywhere: quoted integer version in `ETag`,
  `If-Match` required on writes (428 missing, 412 stale, `*` = any),
  `settings_etag()` in SQL, `common/etag.ts` in the API. Optimistic-locking
  consumers (#3954) use this convention, not a parallel one.

## Permissions / RLS / audit / reset
- New tables RLS + FORCE, pmis_definer-only policy, no pmis_app table access;
  EXECUTE to pmis_app only for the named doors. Decision record deletes with
  the sites part on data reset; stage defs are configuration (KEEP).
- No permission key is added or widened.

## Dependency order
Migration folders apply in folder-name order, so this package is numbered
9920: after 9120 (approval_quorum_policies/votes, #3425, merged on main) and
after the current main maximum 9880. The quorum hook splice is idempotent:
9124 (#3528, policy editor + hook) and 9920 may land in either order; the
second splice finds `wf_quorum_cast` already present and skips. #3528 creates
no quorum table; its UI remains its own carrier.
