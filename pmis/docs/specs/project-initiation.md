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

## Governance completion: actual formation (decisions 318-320, migration 12083)

The generic initiation records above are completed, in the same place and
carrier, by an actual formation layer. One card carries identity/context,
Business Mandate, Business Case, Charter, tolerances, evidence and trace
links to requirement, acceptance, gate, closure and benefit, with one
deficiency list (section, field, owner role, link, severity). Every
assignment and committee seat is an actual active User. Roles are addable in
settings (Admin, Executive/Sponsor, Sponsors, Steering chair/members, Senior
User, Senior Supplier, PMO, Project Manager, engineers, team, quality,
finance, acceptance, operations, contractor, independent Assurance); scope
and actions are separate and cannot exceed the role definition.

Business commissions the Mandate, appoints one Executive and sets Project
Tolerances. The primary Sponsor is that Executive functionally: exactly one
primary, other Sponsors allowed, deputy and delegation recorded; the primary
owns the Business Case, signs the Charter, delegates the PM and answers for
benefits, gates and escalation. The Steering Committee is a formed project
body with Executive, Senior User (requirements, benefits, acceptance) and
Senior Supplier (feasibility, resources, quality) interests, chair, deputies,
quorum, conflict recusal, veto, cadence, minutes, decisions, links and
follow-ups; silence is never approval. Stage Tolerances bound the PM, Work
Package tolerances bound the team, Assurance stays independent. PMO
Controlling is the default, above the PM in governance without daily command
or bypassing Sponsor, Board or independent acceptance; Directive is effective
only after explicit Admin activation. No PMI/PRINCE2 compliance is claimed
and no second methodology is introduced.

Submission freezes the package and fingerprint and refuses mandatory
deficiencies. Approval by the primary Sponsor, or the chair with a
server-computed quorum, creates exactly one draft project, syncs project
membership, forms the committee and leaves the package approved-inactive;
activation is a separate act, and dissolution at closure/benefits/cancelled
keeps history. AI/Ask is visible on the card, committee and PMO dashboard for
analysis and Drafts under the caller's own permissions, membership and scope,
with source, confidence, Diff, Review/Approve of draft application by a
different human, partial application restricted to the draft's paths, and
undo. AI never approves, sends, activates or changes evidence. Migration
12083 adds the six `plc22_initiation_*` / `plc22_steering_*` tables with
forced RLS and definer doors only; notifications ride the existing
`plc22_outbox` and the existing tick escalates overdue reviews.
