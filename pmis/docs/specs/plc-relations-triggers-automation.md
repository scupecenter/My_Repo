# PLC relations, triggers and full automation (32 items)

Items: PLC-074 PLC-075 PLC-076 PLC-077 PLC-078 PLC-079 PLC-080 PLC-081 PLC-082 PLC-083 PLC-084 PLC-085 PLC-086 PLC-087 PLC-088 PLC-089 PLC-090 PLC-091 PLC-092 PLC-093 PLC-094 PLC-095 PLC-096 PLC-097 PLC-098 PLC-099 PLC-100 PLC-101 PLC-102 PLC-103 PLC-104 PLC-105.

- Completes the compute-only plc-relations-wiring / plc-automation-wiring
  doors already on carrier #3916 with a persisted surface in its PMO place:
  route `pmo/plc-automation` linked from the PMO page; API under
  `pmo/plc32` (surface/settings/records/run/tick). No parallel engine, queue
  or dedupe store: occurrence keys are deterministic and the record
  idempotency index is the inbox.
- One typed operation per item: relations report/search/notification/audit
  (definition is not a run, search hides before count, one notification per
  recipient/root/channel/template, audit append-only), AI/mobile/external
  (requester-permission context, proposal only with a source per claim,
  mobile conflict is a human decision, no external write), sequence/workflow
  (acyclic, frozen baseline, link deletion never deletes endpoints, no
  cross-project link), document/contract/finance (single current version,
  pinned dependency, legal hold blocks deletion, allocations never exceed
  contract value, posted entries reverse never delete), resource/risk/QC/map
  (capacity/skill/calendar, realised risk becomes an issue, critical NCR
  blocks the gate, sensitive geometry restricted, version conflict stops),
  event envelope (full envelope, transactional outbox, deterministic
  occurrence key), idempotency inbox (event/entity/version/transition/rule
  key, expected-version and decision guards), loop prevention (acyclic rule
  graph, stored causal-depth limit, no self re-trigger, coalescing never
  swallows critical), notification once (redelivery never duplicates,
  escalation is a new event after SLA only), audit/saga/retry (start/result/
  compensation audit, declared compensation per step, bounded backoff,
  dead letter, kill switch), draft trigger (children/links from template,
  coalesced autosave, no external notification, restore, no silent submit),
  submit/decision (frozen snapshot hash, one decision, reject cancels
  reservations and temporary tasks, approval never activates), activation/
  stage/gate (resources and SLA reserved, no partial transition, conditional
  follow-ups, low-risk automatic only by stored setting), milestone/task
  (verified once per root, WBS/stage/site updated, next opened, blocked
  held, critical path recalculated), delay/tolerance (one state per entity,
  hysteresis enter/exit, entry then escalation only, forecast breach warned
  before commitment), version/revocation (single current version, sessions/
  cache/search/mobile packs invalidated, reassignment, revoked approver
  blocked), sync/external/finance/QC/risk (unique operation, replay-safe
  batch, reversing entry, critical NCR blocks), AI trigger (two keys,
  internal draft only, authorised acknowledgement, permission and version
  checked, compensating rollback, AI never approves or activates), automation
  draft creation (approved request/template/signed external/previewed import,
  no activation, dedupe), fill/check (source and confidence per value, gaps
  and contradictions surfaced, no official value before authorised human
  accept), structure generation (stages/gates/milestones/WBS/tasks/sequence/
  workflow/risk drafts/decisions/documents/meetings/follow-ups, draft only,
  owner per item), approval routing (matrix, quorum, frozen version,
  delegation/alternates, reminder/escalation, reject reason, approval never
  activates), gate readiness (valid evidence only, proposed transition or
  low-risk step by stored setting after the required decision, conditional
  follow-ups), follow-up creation (owner and SLA, root dedupe), drift
  detection (delay/effort/cost/duration/risk/dependency/pattern signals with
  evidence, treatment draft, no baseline change, no silent decision),
  reschedule scenarios (critical-path/capacity/skill comparison, low-risk
  execution with permission and rollback, hard constraint stops), external
  sync (signed, idempotency key, bounded retry, human conflict resolution,
  outage suspends the affected rule only), no-code rules (governed event/
  conditions/actions, dry-run simulation with no write, affected preview),
  rule approval/rollout (creator never approves, approval separate from
  activation, pilot then limited then full, anomaly stops expansion),
  high-risk approval (summary/impact/alternatives/deadline, expiry is never
  approval or execution), limits (dedupe/loop/noise/rate/AI-cost/sync per
  project, user and rule, anomaly suspends and notifies the owner), and
  emergency stop (system/project/type/rule, full audit, rollback/
  compensation/saga for partial failure, periodic review).
- Stored hierarchical settings `ai48.plc32`
  (global/tenant/project/role/user, preview/save/rollback/export/audit),
  scoped records with links/events, notification outbox with DLQ, background
  trigger tick. Real permission grid (module.action), server-derived scope;
  request-body scope/permissions are rejected.
- Migration 12081 (idempotent ai48 core, RLS forced, doors only) with
  byte-identical mirror `db/sql/12081_plc32_persisted.sql`.
- Acceptance/integration/RLS tests pushed. Checking/merging and operational
  acceptance remain separate.
