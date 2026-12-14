# Project initiation (تأسيس المشروع) — carrier #3916

Scope: INIT-01 (one flow/card, classification and tailoring), INIT-06
(Steering Committee as an explicit formation — the one new item that
takes the unified reference total to 429) and INIT-08 (acceptance /
handover / closure / benefit links). The plc22 item codes remain this
carrier's persisted-door and permission-grid keys; INIT-06 adds no second
register, table or decision engine.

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
rises with classification and tailoring: risks at medium/high risk,
large size or a regulatory type; resources and procurement at large size
or an external type; stakeholders for external/regulatory types;
handover/closure for operational types or large size; and any key named
in the stored `plc22.creation` setting `initiationMandatoryKeys`.
Tailoring and caller-supplied levels only ever raise an entry to
mandatory — identity, Steering Committee, the roles matrix and acceptance
are locked mandatory and can never be downgraded, marked not-applicable
or exempted.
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

`steering-committee` (INIT-06) forms the committee (chair,
sponsor/executive, project manager, secretary, at least the configured
voting members, one seat per person, meeting cadence). A named delegate
(`delegateFor`) or substitute (`substituteFor`) may sit for a voting
member when the stored settings allow it (`steeringDelegateAllowed`,
`steeringSubstituteAllowed`); a member with a declared conflict is
recused and their seat never counts toward that decision's quorum.
Approval mode and quorum fraction are stored settings
(`steeringApprovalMode`, `steeringQuorumFraction`).
`steering-decision` records a meeting decision
only when quorum is present (after recusal) AND the decision references the existing gate
decision or quorum policy that took it with quorum met on that engine.
No parallel gate/quorum calculator is created; recording a steering
decision never activates the project by itself.

## Roles, AI/Ask, context, automation

`initiation-role-matrix` is the initiation permission matrix (sponsor,
executive, steering chair/member/secretary, project manager, PMO,
engineer, finance, risk owner, resource manager, operations lead, admin,
user, viewer, ai_ask) under the real
module.action grid and server-derived scope. Admin administers settings
and audit only — no approval, activation, exemption or steering-decision
bypass. AI/Ask (`ai-initiation-draft`)
proposes a draft only — values, place, attributes, relations, diff and
sources — for a permitted human to review/approve, where the reviewer is
the server-derived authenticated user and permission comes from their
real grants, never from a body claim; it never submits,
sends, approves, exempts or activates, and nothing is applied by the
proposal itself. `initiation-context` (INIT-08) gives the PMO initiation queue and
Dashboard context card (open mandatory deficiencies, next gate, steering
state, acceptance/handover/closure/benefit link state) plus typed links
to the acceptance, handover, closure and benefit-review records and the
benefits follow-up owner/date; closure/benefits states block on a missing
acceptance or handover link or a missing benefits follow-up. The
requirement trace remains the owner of the trace chain; go-live never
substitutes technical acceptance and closure is never automatic. Relations are typed links to owner records; triggers run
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

## Steering Committee completion (INIT-08, same carrier, migration 12083)

The committee is formed by policy (type/size/risk and stored settings), not
for every small project; when policy requires it, it cannot be exempted.
Seats are actual Users: chair, secretary, Executive/primary Sponsor (other
Sponsors allowed, one designated primary owns the Business Case), Senior
User, Senior Supplier, PMO, Project Manager (presents, does not vote),
engineers, Admin and the other addable roles. PMO governs above the PM in
governance/portfolio scope and never votes, approves in place of the
committee, or bypasses independent acceptance; Admin administers settings
and audit only, with no vote, approval or activation bypass.

Votes are live: each voter casts their own vote through
`plc22_steering_vote`, or the named deputy inside a limited delegation
(decision kinds and/or expiry); seat validity, voting flag, veto right and
conflict recusal are checked at vote time, abstention counts toward presence
never approval, and silence or a missed deadline is never approval. Nobody —
chair, PMO, Admin or AI/Ask — records votes for others. Quorum is read from
the live vote rows (`plc22_steering_quorum`); a stage-gate decision must
reference the live gate decision for the same project and match it, and a
named quorum policy is evaluated live on the existing quorum engine with
counted seats required to be eligible there. No parallel gate/quorum engine
is created.

Meetings carry agenda, attendance and minutes (`plc22_steering_meetings`,
`plc22_steering_attendance`); minutes are a record, never a decision, and
saving minutes approves nothing. Meeting-due and minutes-overdue alerts ride
the existing notification outbox and tick. A recorded decision needs a
pinned decision pack: current package version and fingerprint, evidence,
Business Case and Charter links, reason and follow-ups, and a held meeting
with quorum attendance when a meeting is named. A tolerance exception needs
a forecast breach escalated before commitment; a commitment already made is
never retro-approved. AI/Ask remains Fully Supporting for analysis and
Drafts under the caller's own permissions with server-side partial
application of only the draft's paths after human Review/Approve; AI never
votes, decides, approves, sends or activates. PRINCE2 governance order and
PMI tools are integrated in one system with no compliance claim.
