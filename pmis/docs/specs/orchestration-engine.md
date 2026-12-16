# Orchestration engine (one registry gathers every engine)

Carrier: #3471, migration 4297 (`automation_flows` + `automation_flow_fires`), contract 0.15.4297.
This is the ONE survivor. Everything below is complete settings: a System Admin only chooses,
activates and adds data on Settings > Alerts > Automations; no coding is ever needed.

## Intake (every engine drives it the same way)
- Event intake: `automation_emit_event(source, event, subject, dedupe)` — PMO, approval, task,
  register, finance, integration, notification, report, document, calendar, or any new engine code.
  Subject carries the relations/links: `record_id`, `project_id`, `demand_id`, `decision_id`,
  `gate_key`, `decision`, `register_key`, `field`, `region_id`, `recipient_ids`, `label`.
  Idempotent: the fire claim is `(rule, period_key, target)`; a repeat emit fires nothing.
  A failing flow releases its claim for retry and never fails the emitting engine.
- Daily pending scan (job_registry-gated `automation_flows` step): state/date/idle/weekly/scheduled.
- Transactional outbox + cross-layer dedupe (P4): the occurrence identity is canonical and layer-free
  (`subject.occurrence_key`, else the dedupe argument; never source/event), so the same occurrence
  emitted by PMO and by a PMIS engine fires once. `automation_event_outbox` (UNIQUE dedupe_key) is
  enqueued in the emitter's transaction when the `outbox` switch is ON, drained immediately and by the
  daily job (`automation_outbox_drain`), with admin settings for max attempts, retry minutes and batch;
  exhausted rows are `dead` with `last_error` kept. All switches OFF by default.
- Emitters wired in their carriers (guarded, merge-order safe, no-op while intake OFF): stage-gate
  decisions #3871 (`pmo/gate_decided`), programme/project membership #3915, portfolio/project #3913.

## Triggers (closed, all selectable on the admin screen)
`state_changed`, `date_reached`, `record_idle`, `weekly_status_missing`,
`pmo_event` (`gate_decided`, `demand_accepted`), `engine_event` (source + event),
`record_event` (`created`, `updated`, `field_changed` + field), `scheduled` (every N hours).
Conditions: saved-views filter tree on register triggers.

## Actions (1..10, in order, all selectable on the admin screen)
`notify`, `escalate`, `email` (audience system_admin/module/group/role/ball_holder/explicit,
EN/AR templates with {{record}} {{region}} {{state}} {{days}} {{due}} {{field}} {{register}}
{{week}} {{event}} {{source}} {{decision}} {{gate}} {{project}}), `webhook` (outbound destinations
listing `automation_flow`), `assign`, `transition` (entry/review only, never approved/voided),
`create` (entry draft, source automation), `fill` (non-derived field), `comment`,
`link_proposal`, `pm_draft`. Record actions never write an approved/voided record in place.
Each executed new action is audited `automation_action`; emits are audited `automation_event_emit`.

## Settings (complete, OFF by default)
`automation.orchestration`: master `enabled` + `assign`/`transition`/`create`/`fill`/`comment`/
`escalate`/`email`/`webhook`/`event_intake`/`outbox`, each a switch on the admin screen, plus
`outbox_max_attempts` (1–20), `outbox_retry_minutes` (1–1440) and `outbox_batch` (1–500), saved with a reason
and audited. Rules themselves start OFF; preview (dry run) and fire log per rule.
Scheduling is the existing `job_registry` (the `automation_flows` loop is gated like every loop).

## Governance automations (10930, Ahmed approved 2026-12-12)
Settings `automation.governance`, screen Settings > Alerts > Automations, all OFF by default.
Admin only chooses, activates and adds data; reason + audit on save; preview counts candidates
and writes nothing; daily `automation_flows` job runs under global/per-kind caps with a
(kind,target,period) journal, per-action audit and central `notify_emit` notifications.
1. Approval: escalate after days to ball holder; optional auto-approve after days, one level
   per run, returned exclusion, register allowlist, max level, final approval only if allowed,
   never while quorum votes are pending. Uses register workflow doors.
2. Duplicate merge: normalized exact external-party name + same type, confidence threshold,
   party-type allowlist; uses `admin_merge_contractors` only (skipped until that carrier merges).
3. Data-quality repair: entry/review only, never approved; trim/collapse/empty-to-null/email
   lowercase toggles, register allowlist.
4. Quarantine release: clean scan, minimum age, profile allowlist; skipped scan only if
   explicitly allowed, infected/pending never; uses `attachment_set_status` only.
5. Permission renewal: role assignments + delegations expiring within window, extension days,
   bounded renewals, System Admin exclusion, parent-delegation bound; revoked/expired never.
Dependencies: duplicate needs contractor-merge carrier; quarantine needs attachment carrier.
Their absence is shown as doors OFF and the run skips that kind; no duplicate store is built.

## Carry proof (duplicates retired without loss)
- #3405 alert-rule actions assign/transition/create/fill/email/webhook + OFF settings: carried above.
  Alert rules keep their notify behaviour; action execution lives here, one truth.
- #3061/#3169 recipes record created/updated/field-changed + scheduled triggers, assign/set-field/
  comment/link-copy/PM-draft actions, conditions, preview/log: carried above (set_status = transition,
  create_record = create; phase-2 stored-only actions now execute, settings-gated).
- #3175 builder rules/starters/preview/log/record tab, notify-only: superseded by this registry.
- #3916 PMO registry kinds gate_decided/demand_accepted: carried as `pmo_event` + explicit audience.
  Note: 9672 as pushed never inserted a flow (register door) and never claimed a fire (emit door);
  both are real here. PMO emitters call `automation_emit_event('pmo', ...)`.
- #1947/#2032 scheduler engine/registry: duplicate of main `job_registry` + job-gate; not carried
  because main already has it, and this step is now gated by it.
Kill/close of the duplicate carriers is a merge-order decision for the merge agent; nothing here
depends on them and merging them as well would create two truths.
