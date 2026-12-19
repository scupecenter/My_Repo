# Automation guardrails (AI-05.03/04/06/07/08/10, PLATREV-28, APPROVED-05/06)

Surface in place: `/ai/design48/automation` (Automation centre), persisted
hierarchical settings `ai48.automation` (global -> tenant -> project -> role
-> user, preview/save/rollback/export/audit), scoped records with
links/events/audit, notification outbox with DLQ, background trigger tick.
Permissions are the real grid (`ai.view/edit/approve`); scope is
server-derived and a request body carrying scope/permissions is rejected.

- AI-05.03 guard-run: idempotency key (duplicate = no-op), hourly/daily rate
  caps from stored settings, bounded retry then DLQ with owner alert,
  per-run timeout.
- AI-05.04 approval-gate: external-send/data-edit/commitment gate in every
  mode; only a narrow, approved, audited, unexpired, action-scoped
  exception record waives it; rejected/expired never executes.
- AI-05.06 loop-check: cycle detection over automation edges plus
  same-record write conflicts; co-activation refused until resolved,
  decision recorded.
- AI-05.07 goal-plan: natural-language goal to a review-only plan (tasks,
  dependencies, proposed owners, due offsets, missing inputs, risks,
  approval points); never immediate execution.
- AI-05.08 ops-mode: consult-only advises, draft-with-approval drafts,
  low-impact executes inside bounds and stops at any high step.
- AI-05.10 limits-check: never sign, pay, send externally or delete; data
  edits only via the AI-03.16 governed write; requester's own grants only.
- PLATREV-28 observability: instance trace, stuck detection against the
  stored SLA, safe replay with idempotency key and approval.
- APPROVED-05 scheduler-registry: one unified job_registry plus approvals
  inbox; duplicate pmo_ticks registrations are refused.
- APPROVED-06 settings-changed: settings_changed events flow into
  automation once per change id, linked and notified.

Migration 12042 expanded in place (guard lookup index; no new table or
permission key; RLS unchanged), mirror identical. Checking/audit/CI on the
exact head, merging and operational acceptance remain separate.
