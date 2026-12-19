# PLC trigger and full-automation wiring (PLC-079..PLC-105, carrier #3916)

The pure rules for this slice already lived in this carrier —
`plc-event-contract.ts` (PLC-079/080/082/083/086/101) and
`plc-relations-automation.ts` (PLC-081, PLC-084, PLC-085,
PLC-087..PLC-100, PLC-102..PLC-105) — with no API surface.
`plc-automation-wiring.ts` composes them behind four compute-only
doors on the existing PMO path controller. Every door returns a
plan/decision and writes nothing; execution stays with the one
existing door per concern (automation intake/outbox, approval and
quorum, tasks, the central notification unit, Ask). No parallel
engine, no second decision calculator, no new queue, table,
migration or permission key.

## Doors

- `GET /pmo/plc/automation` — the numbered reference: 27 items
  PLC-079..PLC-105, item-to-rule map, the one confirmed event
  (`pmo` / `plc_stage_transitioned`), refused kinds (gate approval,
  activation, commitment, safety keep their governed paths),
  generated kinds and guards.
- `POST /pmo/plc/automation/event/preview` — PLC-079/080/082/083/
  086/101. Builds the full event envelope (entity, version, actor,
  time, source, correlation, causation, reason), a deterministic
  occurrence key, a duplicate-vs-apply-once decision against the
  caller's seen keys, a dry-run simulation of matching flows with
  one notification per explicit recipient, and an optional
  compensation record (a new authorised decision; the original is
  never deleted or rewritten). The caller emits through the existing
  `automation_emit_event` intake inside the transition's transaction,
  so the outbox row exists if and only if the transition commit does.
- `POST /pmo/plc/automation/trigger/plan` — PLC-081 (rule graph:
  acyclic, bounded causation depth, no self-retrigger, critical
  events never coalesced), PLC-084 (draft trigger never submits
  silently, no external notification), PLC-085 (submit freezes the
  snapshot and starts one workflow/decision; rejection needs a
  reason and cancels reservations; approval never activates),
  PLC-087 (milestone/task trigger deduped by root event), PLC-088
  (tolerance hysteresis: entry notifies once, then escalation only;
  forecast breach escalates before commitment), PLC-089 (version
  revocation invalidates sessions/cache/search/mobile bundles and a
  revoked approver can no longer approve), PLC-090 (sync trigger:
  unique operation, duplicate no-op, critical NCR blocks, finance
  correction by reversing entry only, no external write), PLC-091
  (AI trigger: proposal and action are two keys; internal draft
  only with authorised acknowledgement, permission and version
  checks; never external, never auto-approving).
- `POST /pmo/plc/automation/plan` — PLC-092 (draft creation from
  approved request/template/signed external/previewed import,
  idempotent, similar record proposes a link, never activates),
  PLC-093 (fill proposals with source and confidence, unofficial
  until an authorised human accepts), PLC-094 (generation of linked
  drafts of every PLC kind, impact preview before an impactful
  save), PLC-095 (approval routing by matrix and quorum against a
  frozen version; activation needs its own decision), PLC-096 (gate
  readiness from valid evidence; conditional pass needs an
  exception), PLC-097 (follow-up tasks/notifications/reports with
  owner and SLA, deduped by root event), PLC-098 (anomaly detection
  drafts remediation; never changes a baseline or decides silently),
  PLC-099 (reschedule scenarios; hard constraint stops and
  escalates), PLC-100 (external sync signed, bounded retry, human
  conflict decision, no impactful external write in release 1),
  PLC-102 (rule approval with creator/approver separation, staged
  activation, expansion stops at the error limit), PLC-103
  (high-risk action becomes an approval request; expiry is neither
  approval nor execution), PLC-104 (rate and cost limits per
  project/user/rule; anomaly suspends and notifies the owner),
  PLC-105 (emergency stop by scope with full audit and
  rollback/compensation/Saga recovery).

Bodies are strict: no scope, permission, tenant or user-right field
is accepted, so none can be forged; the caller right is read live
(dashboard view, as with the template doors).

## Still owed (no completion claim)

Stored trigger/automation settings and rule records behind SQL
doors, web/mobile surfaces, wiring the plans into the live
transition save path, checking, exact-head audit and merging.
PLC acceptance stays 0/72 and PLC complete stays 0/140 until those
land and are proven.
