# Automation reliability OPS-01..OPS-05

Migration `99990_automation_reliability_ops01_05` (mirror
`db/sql/99990_automation_reliability_ops01_05.sql`), contract
`0.15.99990`, screen Settings > Alerts > Automation reliability
(`/admin/settings/alerts/automation-reliability`), API
`/settings/automation-reliability`.

One reliability layer over the engines that exist: the 4297 automation
flows, the 4298 ordered event bus, the 9991 integration framework and
the 99994 circuit breaker / dead-letter automation. No parallel queue,
no second record writer, no new permission key (reads take
`admin.settings`/`admin.integrations` view, writes take edit, every
write takes a reason and is audited). Complete settings live in the
`automation.reliability` settings key, declared in the settings
registry and edited only from the screen.

## OPS-01 — Echo / ping-pong prevention

Every event through the one intake door `automation_emit_event` carries
an envelope: `origin_actor`, `correlation_id`, `hop_depth`,
`max_hop_depth`. The envelope is stamped on `automation_event_outbox`
and every decision is journalled in `automation_event_journal`.

`automation_event_guard(envelope)` is the adapter door a connector or
trigger calls before emitting (typed in-process adapter:
`AutomationReliabilityService.guardEvent`). Decisions:

- `accepted` — first sight of this actor in the correlation chain.
- `duplicate` — the exact envelope was already accepted; the canonical
  dedupe of 4297/4298 answers, nothing fires twice.
- `suppressed_echo` — the actor re-enters its own correlation chain at
  a deeper hop (A → B → A). Queues nothing, fires nothing, returns the
  decision; never an exception into the emitting engine.
- `suppressed_hop` — `hop_depth > max_hop_depth` (per-event value,
  else `default_max_hop_depth`, clamped by `max_hop_depth_ceiling`).

With no signed actor/job context the 4297 contract is kept exactly
(dispatch answers `off`, or the intake check raises).

## OPS-02 — Field-conflict policy + manual review

`integration_conflict_policies`: one row per (connector, record type,
field); `record_type = '*'` and `field_key IS NULL` are the wider
scopes. Strategy is `pmis_wins`, `external_wins` or `manual_review`.
Resolution order: field row → record-type row → connector row →
`conflict_default_strategy` setting (ships `manual_review`).

Adapter door `integration_conflict_evaluate({connector_key,
record_type, record_id, correlation_id, fields: {field: {pmis,
external}}})` (typed adapter `evaluateConflict`). Equal values resolve
silently. Manual fields queue once in `integration_conflict_review`
(an open row for the same field is reused and refreshed). The review
screen shows both values; a decision (`pmis` / `external` / `reject`,
reason, audited) returns the chosen value for the caller to apply
through its own record door — this layer never writes records itself.

Integration points for the unmerged carriers: ERP sync (#4272), Jira
sync (#4303) and Slack/chat webhooks (#1812) call
`integration_conflict_evaluate` (and `automation_event_guard` with
their connector as `origin_actor`) from their sync paths when they
merge; inbound/outbound on main use the same doors. Their queues,
breakers and dead-letter handling are not duplicated here.

## OPS-03 — Saga / compensation

`automation_sagas` + `automation_saga_steps` are the step-state ledger
(pending → running → succeeded/failed → compensating → compensated /
compensation_failed / skipped). `automation_saga_start` registers the
ordered steps with their compensation keys and per-step
`max_attempts` (default `saga_max_attempts_default`).
`automation_saga_step_result` records each outcome: a failure retries
with `saga_retry_minutes` backoff until the limit, then succeeded
steps with a compensation key move to `compensating` (reverse order
is the caller's execution order; the ledger holds the state) and
System Admins are alerted through the central notifications unit.
`automation_saga_compensation_result` closes each compensation; any
failed compensation ends the saga as `compensation_failed` with a
second alert — never reported as compensated. The hourly
`automation_reliability` job (seeded OFF, the activation lock)
surfaces due retries, stale compensations and overdue conflict
reviews. Durable-job execution (#4282, SKIP LOCKED) remains the
executor; this ledger is the state it reports into.

## OPS-04 — Service identity + ownership transfer

`automation_service_identities`: scoped, expiring, non-person
identities for scheduled work. Scopes come from a closed list
(`automation.emit`, `automation.saga`, `integration.sync`,
`integration.conflict_evaluate`, `jobs.run`, `notifications.send`,
`reports.export`); anything else is refused at save.
`automation_service_identity_authorize(code, scope)` fails closed
(unknown / disabled / expired / scope not granted).

`automation_job_ownership` names each scheduled job's owner, fallback
owner and service identity. When a user is disabled, suspended or
soft-deleted, a trigger moves their job and identity ownership to the
fallback, else their manager, else the admin pool (owner NULL +
alert), logging every move in `automation_ownership_transfers`. A
transfer never changes a scope list and never grants a permission:
the new owner gains no right from owning, and the identity keeps
exactly its scopes. `ownership_transfer_enabled` switches the
automatic path; the screen also offers a manual transfer.

## OPS-05 — Dry-run before activation

`automation_dry_run({rule_id} | {trigger, actions})` evaluates a saved
or draft automation/escalation rule with the same trigger shapes the
pending scan uses (`state_changed`, `date_reached`, `record_idle`,
`weekly_status_missing`, `scheduled`; event triggers report their
actions/audiences with zero current targets). It returns the affected
records (bounded by `dry_run_max_targets`) and the notifications that
would be sent (recipients resolved through
`automation_flow_recipients`), storing only the report row in
`automation_dry_runs`. No fire, no notification, no record write.

With `dry_run_required_before_activation` on, a database trigger
refuses switching a rule on without a dry-run report fresher than
`dry_run_valid_hours`; `GET .../rules/{id}/activation-check` reports
the same decision to the screen before the attempt.
