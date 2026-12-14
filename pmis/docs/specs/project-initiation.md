# Project initiation (تأسيس المشروع) — carrier #3916

One creation card and one form (`/pmo/plc-creation`), reached from the
projects list (`?from=projects-list`) or from PMO (`?from=pmo`). An
accepted request opens or resumes exactly one draft: lookup by request id
or idempotency key before creating, with the plc22 unique index
(owner+item+kind+key) as the second guard; resubmission never duplicates.
The first save captures identity (code/title), type, size, risk level,
portfolio, source and the PLC template + version.

## Initiation card

`initiation-card` (PLC-061) assesses 15 entries — identity, business
case/feasibility, scope, benefits, budget/funding, schedule, risks,
resources, procurement/contracts, stakeholders, Steering Committee, roles
and permissions, PLC lifecycle copy, acceptance criteria, handover/closure
— each linked to the record that owns that plan (demand, finance, risk
register, resource plan, contract, PLC copy, acceptance test). Plans are
never copied into the card. Every entry is mandatory, optional, not
applicable (shown reason) or exempted (reason + approver + future expiry;
an expired exemption reopens the deficiency). Acceptance, Steering
Committee and the roles matrix can never be exempted. Mandatory level
rises with size/risk (risks at medium/high risk or large size; resources
and procurement at large size) and with stored `plc22.creation` settings.
Deficiencies carry a direct link to the owning record and a closing role.

## Freeze, approval, activation

Submission freezes the record, PLC version, responsibility matrix,
decision path, pinned policy and the initiation version with a SHA-256
fingerprint (Sham fingerprint for the user). Approval of the frozen
version is separate from activation; the creator never approves; there is
no default auto-approval; `targetState: active` at submit is refused and
the state machine has no draft/review -> active edge. Activation needs
the readiness list: approval, owner, members, dates, budget or exemption,
Steering Committee formed, PLC project copy ready (stages/gates), and a
complete initiation card (settings `initiationRequire*`, default on).
Approved-inactive stays outside switcher, execution, indicators, global
search and operational reports.

## Brief / Charter / PID, PLC

`initiation-generated-views` generates Brief, Charter and PID as views
over the frozen version only (owner, sponsor, scope and frozen version
required), each fingerprinted, never edited in place; change means a new
frozen version and regeneration. The PLC project copy, its stages and
gates come from the existing PLC core/template wiring; the views carry
the stage/gate/owner list of the pinned template version.

## Steering Committee

`steering-committee` forms the committee (chair, sponsor, project
manager, secretary, at least the configured voting members, one seat per
person, meeting cadence). `steering-decision` records a meeting decision
only when quorum is present AND the decision references the existing gate
decision or quorum policy that took it with quorum met on that engine.
No parallel gate/quorum calculator is created; recording a steering
decision never activates the project by itself.

## Roles, AI/Ask, context, automation

`initiation-role-matrix` is the initiation permission matrix (sponsor,
steering chair/member, project manager, PMO, finance, risk owner,
resource manager, operations lead, viewer, ai_ask) under the real
module.action grid and server-derived scope. AI/Ask (`ai-initiation-draft`)
proposes a draft only — values, place, attributes, relations, diff and
sources — for a permitted human to review/approve; it never submits,
sends, approves, exempts or activates, and nothing is applied by the
proposal itself. `initiation-context` gives the PMO initiation queue and
Dashboard context card (open mandatory deficiencies, next gate, steering
state) plus acceptance/handover/closure context from the requirement
trace; go-live never substitutes technical acceptance and closure is
never automatic. Relations are typed links to owner records; triggers run
on the existing plc22 tick and notification outbox (owner record linked
-> re-assess, exemption expired -> reopen, card complete -> submit may
freeze, deficiency ageing -> escalate; expiry never approves). Settings
are the stored hierarchical `plc22.creation` document with preview, save
with reason, rollback, export and audit. No new migration, table, engine
or PR: everything rides the plc22 persisted doors of this carrier.
