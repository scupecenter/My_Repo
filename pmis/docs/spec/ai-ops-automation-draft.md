# AI-05 operations manager and automation draft (migration 12103)

Off by default: `ai.config.write.ops = {enabled: false, mode: "simulate_only",
max_records: 100, history_days: 30}`, changed only through the AI write settings door
(two-admin staged save when enabling, per 9650 governance) and shown as a toggle in
Settings > AI > Write. Enabling QC is likewise a relaxing, staged change.

- `POST /ai/write/ops-plan` (ai.write right, ops on): a natural-language goal or
  automation instruction becomes a multi-step draft plan (trigger, preview, QC gate,
  approval, execute through governed doors, monitor) with dependencies, approval points,
  per-step idempotency keys and safe-retry policy (bounded retries only for
  non-high-impact steps; high-impact steps are never retried automatically).
- The plan runs with the requester's permissions only (`requester_scope:
  requester_only`); it never widens access, signs, pays, sends externally or deletes.
  Delete/pay/approve are flagged high-impact and stop at approval.
- Historical simulation: supplied past events are replayed against the draft trigger and
  actions to list which records it would have acted on (capped by `max_records`);
  nothing executes and the draft stays off (`simulate_only`) until created and approved
  in the automation centre.
- Loop and conflict detection: trigger/action graph cycle detection over existing
  automations plus the draft, self re-trigger warnings, and conflicts with existing
  automations doing the same action on the same trigger.

Not built here: a persisted operations-manager run with live progress tracking and
escalation, and activation inside the automation centre. The draft, simulation, loop
detection and approval contract above are what that activation consumes.
