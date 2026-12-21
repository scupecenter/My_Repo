# Initiation stakeholder/communications + configuration/change (carrier #3915)

Status: rule slice, compute-only assess door and the live
apply/release/undo doors with the initiation surface landed in this
carrier (2026-12-14, Ahmed's initiation execution order 13:47 EET).
No new PR, no closure, no force, no migration, no new permission
key. No completion claim: checking, exact-head audit, CI, merging
and operational acceptance remain separate.

## Already in this carrier (reused, not rebuilt)

Stakeholder register with influence/interest, the 25-cell map,
communication plans/items — planning only, sending stays with the
notification system (migration 9697); change control boards, CCB
members, change requests with automatic codes, decisions, the
portfolio change log and baseline re-freeze (migration 9692);
PLC-072/073 change/feasibility rules with stored settings and the
compute-only assess door.

## Added in this slice

`sham/apps/api/src/pmo-features/initiation-stakeholder-configuration-rules.ts`,
proved by `sham/apps/api/test/initiation-stakeholder-configuration.test.ts`
(pure), exposed as `POST /pmo-features/initiation/context-assess`
(compute-only, gated by the stored plc_* settings alone, off by
default with the kill switch; writes nothing, sends nothing):

- **Stakeholder/communications initiation context**: each
  stakeholder bound to the project and initiation phase with role,
  influence/interest, derived engagement strategy
  (manage-closely / keep-satisfied / keep-informed / monitor),
  named owner, channel, cadence and decision rights. A planned
  communication names only stakeholders inside the context and is
  released only by an authorized approver
  (`approvals.approve` / `change_control.approve`); planning alone
  never sends.
- **Configuration management**: configuration items versioned,
  owned, related to each other and to their baseline version; an
  approved item is superseded by the next version and kept, never
  edited in place; self-relations and unknown relations refused.
- **Justified change request**: justification required, scope
  in/out with overlap refused, the full PLC-072 impact assessment
  (feasibility, scope, time, cost, quality, risk, gates,
  milestones, WBS, sequence, contracts), affected configuration
  items and stakeholders to notify. The requester never decides
  their own change; approval creates the next baseline version and
  keeps the previous one, rejection keeps the version and needs a
  reason.
- **Relations, triggers, automation, settings**: the triggers an
  approval fires are declared up front (supersede configuration
  items, re-freeze baseline, notify stakeholders, update the
  communication plan) and gated by the stored `change_control`
  settings whose guards are locked — automation never fires
  without an approved change and the requester can never approve.
  The assessment returns the relations, the declared/fired
  triggers, the approval state and a PMO Dashboard payload
  (stakeholders by engagement strategy, communications planned/
  released, configuration items by state, change decision,
  baseline versions, pending triggers, approvals needed).
- **Decision evaluation and AI**: an optional change decision is
  evaluated with the decider taken from the signed-in user and a
  real `approvals.approve` / `change_control.approve` grant; the
  requester never decides. AI may draft the proposal
  (`proposed_by_ai`) only within the requesting user's own
  permissions and can never approve, release or send. The web
  client hook `useAssessPmoInitiationContext` and the OpenAPI
  paths for this door and `plc-change/assess` (INIT-07 links)
  are in this carrier.

## Live writing, surface and notification release

`POST /pmo-features/initiation/context-apply` assesses first, then
writes through the existing doors only: stakeholders and the
communication plan/items (9697, plan draft until release/approval),
the change request/decision and baseline re-freeze (9692), and
configuration items plus the context receipt as ai48 records
(PLC-072) with relations/links. An AI proposal applies as drafts
only (no decision, no release, no notice); a decision needs a real
`approvals.approve` / `change_control.approve` grant, the decider
is the signed-in user and the requester never decides. On approval
the affected configuration items are superseded by their next
approved version (the old version kept), the baseline re-freezes
and the communication plan activates only under the stored
automation settings, and stakeholder users are notified through
the ai48 outbox into the unified notification centre. The
idempotency key replays the stored receipt; a different payload
under the same key conflicts.
`POST /pmo-features/initiation/communications/release` releases one
planned communication (approver grant only, plan active, notices
through the same outbox, idempotent per communication), and
`POST /pmo-features/initiation/context/:id/undo` undoes a live
apply before any change decision (configuration drafts close, plan
back to draft, context stopped; a decided change is reversed only
by a new change request). The initiation surface at
`/pmo/initiation` (linked from PMO) drives assess, live apply,
release and undo with Arabic/English labels.

## Still owed (named, not claimed)

Checking, exact-head audit, CI, merging and operational
acceptance; no completion claim is made here.
