# Project initiation scope/requirements + AI creation drafts (carrier #3873)

Status: rule slice + wbs21 surface operations landed in this carrier
(2026-12-14, Ahmed's initiation execution order 13:47 EET). No new
PR, no closure, no force, no migration, no new permission key, no
parallel workflow engine. No completion claim: checking, exact-head
audit, CI, merging and operational acceptance remain separate.

## Already in this carrier (reused, not rebuilt)

WBS packages/tree with scope in/out (PLC-029/030), task context and
fields with project/phase/package consistency (PLC-031/032),
Sequence FS/SS/FF/SF with lag/lead, calendar, timezone and phase
attribution (PLC-034), pre-publish sequence checks (PLC-035),
baseline/forecast/actual with critical path and float (PLC-036),
governing-date impact (PLC-037), workflow draft/approve/publish
separation with guarded transitions and publish validation
(PLC-038..040), and the persisted wbs21 surface: hierarchical
settings, scoped records with links/events/audit, notification
outbox, idempotency keys and real permission-grid checks.

## Added in this slice

`pmis/apps/api/src/pmo-wbs/initiation-scope-ai-draft-rules.ts`,
proved by `pmis/apps/api/test/initiation-scope-ai-draft.test.ts`
(pure), exposed as wbs21 operations `initiation-scope` (PLC-029)
and `ai-creation-draft` (PLC-031) so records, audit and idempotency
flow through the existing doors:

- **Initiation scope statement**: statement, scope in, explicit
  exclusions (overlap refused), requirements each traced to one WBS
  package and phase with source and acceptance, assumptions and
  constraints, versioned; approval freezes that version and is
  never self-approval. Later scope change is a change request
  (#3915), never a silent edit.
- **AI-assisted creation drafts** for Task, Milestone, Workflow, WBS
  and Sequence: the user asks for a specific item and the proposal
  carries the chosen placement (project/phase/package), values and
  attributes, relations, owner, dates, dependencies, evidence and
  cited sources, plus a field-level diff/preview against the
  current project.
- **Review/edit/approve/reject** under a role matrix (requester,
  reviewer, approver, publisher, viewer): the requester never
  reviews, approves, rejects or publishes their own draft, approval
  needs `approvals.approve` (`workflow_versions.approve` for a
  workflow draft, `deliverables.approve` for a WBS draft, or
  `change_control.approve`), rejection needs a reason. The actor,
  role and approver are server-derived from the signed-in user and
  their real grants: a request body names only the original author
  or requester for the separation check, and no reviewer/approver
  identity or grant is ever fabricated to complete a step. A WBS
  draft names its parent package as a `parent` relation; values,
  attributes, relations and assignees ride in the proposal and its
  diff.
- **Only approval enters the project officially.** Before approval
  nothing is committed, sent or activated; approval itself still
  sends and activates nothing.
- **Audit, idempotency, undo**: every step appends an audit event;
  the same idempotency key with the same payload replays the same
  draft and with a different payload conflicts; edits can be undone
  only before approval.
- **Workflow drafts**: definition, approval and publishing remain
  three separate steps with separate powers on the existing
  workflow engine; publishing is the first moment anything may
  activate, and only for an approved workflow draft.

## Still owed (named, not claimed)

Persisted multi-step draft sessions across separate requests (today
each wbs21 run carries the full proposal and persists its audited
result record), the dedicated review screen with visual diff, and
live AI generation wiring (the proposal contract is ready; no live
model call is made by this slice).
