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
deficiencies. Approval by the primary Sponsor as the named Executive decision where
policy forms no committee, or by the Steering Committee under its
mandatory quorum policy where policy forms one, creates exactly one draft project, syncs project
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
chair, PMO, Admin or AI/Ask — records votes for others. Live votes are registered under the bound quorum policy and the
verdict is read from `approval_quorum_evaluate` alone
(`plc22_steering_quorum` is a display preview only); a stage-gate decision must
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

## INIT-08 audit hardening (same carrier, migration 12083)

Stored `plc22.creation` initiation policy is authoritative: the global Admin
layer sets quorum percent, majority rule, veto interests, deputy voting,
meeting cadence, authority limits, enabled, PMO mode, AI settings,
required-for sets and tolerances; tenant/project layers may only tighten
every one of them (more frequent cadence, smaller authority limits, no
switching back on, no weaker PMO mode, no wider AI surface), and the role
and user settings layers can never carry or relax governance policy — one
rule in the TypeScript merge, the settings save/resolve doors and
`plc22_initiation_policy`. A package
payload that disagrees with stored quorum/majority/cadence/deputy policy is
a mandatory deficiency, and the committee snapshot is taken from stored
settings in the database door, never from the payload. Veto belongs only to
a policy-authorized interest on a voting seat. PMO, Admin, secretary,
observer and Project Manager seats are stored non-voting and are refused at
the vote door by role, however `voting: true` is written.

Every committee decision binds live reads by kind: `stage_gate` must
reference the live gate decision for the same project and match it; every
committee kind binds a named active quorum policy
or the stored active `defaultQuorumPolicyId`, evaluated live through
`approval_quorum_evaluate` on the existing quorum engine with the counted
live steering votes registered under that policy. Neither named nor
stored default is refused; there is no committee-snapshot fallback and no
parallel calculator. The interface passes `quorumPolicyId` on both decide
doors.
Decision links must be live records of this package/project (evidence
record; Business Case and Charter as this package's owned/signed sections
or live records of that kind), and follow-ups are mandatory per stored
policy (default every committee decision) with a live owner and future due
date. The interface selects the decision kind, gate decision, quorum
policy, held meeting, live link records, follow-up and tolerance pack; it
never fabricates refs or sends empty follow-ups.

A tolerance exception matches its limit to the package tolerance capped by
stored policy, matches its forecast to a live forecast owner record for
this package/project documented before escalation, and requires the
escalation recorded by its actor before commitment through
`exception-escalate`; the decide door re-reads that prior record whoever
its authorized actor was (for example the Project Manager), so the
chair/primary Sponsor recording the Board decision need not be the
escalating actor, and the pack must name that actor and time exactly. AI Draft
Review/Approve always needs a different human, with no Admin maker
exception. Meeting attendance is per seat: the attendee is the member or
their named deputy, the seat is live at the meeting time, one person
cannot present two seats, conflicts are recorded and never count toward
quorum, and counted meeting votes need the voter present for that seat.

Background automation runs the trigger tick and initiation tick in one
signed job transaction and logs failures instead of swallowing them. Tick
thresholds (review deadline, decision-pack lead, minutes due, cadence)
come from stored policy; a held meeting sets the next cadence due date and
the tick schedules the next meeting once. Database triggers on package
status, recorded decisions and meetings enqueue deduplicated outbox
notices (including follow-up owners) through `plc22_outbox.dedupe_key`, so
replays do not duplicate notifications. No new tables are added; the
dedupe column rides the already classified `plc22_outbox` (data-reset
DELETE with project data, settings KEEP) and all doors remain definer-only
under forced RLS.

## INIT-08 final audit repair (same carrier, migrations 12082/12083)

Partial stored initiation documents deep-complete identically in
TypeScript (`completeInitiationPolicy` / `mergeInitiationLayers`) and SQL
(`plc22_initiation_policy_complete` / `plc22_initiation_policy_merge` /
`plc22_initiation_policy`): every base key survives a partial overlay, a
lower layer tightens only, partial nested documents complete from the
base then the defaults (the `scheduleDays` authority cap is the audit
example), tolerances keep every level and metric at `min(base, overlay)`
so the exception `policy_limit` is never null for a known level/metric,
and AI safeguards OR over the completed base (never written back false)
with surfaces intersected and forbidden actions unioned. Saving a
partial document is accepted; malformed nested values are refused in
both the TypeScript policy validation and the settings save door.

A tolerance exception is recorded with server-derived actor and time:
the interface sends numbers and reason only, `exception-escalate` stamps
the signed-in actor and `now()`, and `plc22_initiation_json` exposes the
live `exception_escalations` records so the interface selects a prior
record and sends its real actor/time verbatim in the decision pack. No
render-time clock and no claimed current user ever names an escalation.

Decision authority on the initiation package is explicit, never a
fallback inside the committee door. When stored policy forms a Steering
Committee, approved/rejected is a committee decision and always binds a
named active quorum policy or the stored active default. When policy
forms no committee, approved/rejected by the one accountable
Executive/primary Sponsor is an Executive decision
(`executive_sponsor_no_committee`), named as such in code, pack,
interface and this spec, binding no quorum policy because it is not a
committee decision (PRINCE2 Board authorization applies where a Board
is formed; the Executive remains the single accountable authorizer
where none is). Returned is return for rework
(`return_for_rework`) by the Sponsor or chair: it authorizes nothing,
is not a committee decision, and binds no quorum policy. A chair who is
not the Executive records only a committee decision with its mandatory
policy. Every other steering kind is a committee decision with a
mandatory policy.

The existing quorum engine (#3528) is the sole quorum/majority/veto
verdict for a committee decision: live votes are registered under the
named or stored-default policy at cast time when a policy is bound (and
at the decision door for any counted vote not yet registered), a veto
vote registers as the reject it is under the policy reject threshold,
and `approval_quorum_evaluate` state alone decides approved/rejected
(a recorded `vetoed` is that engine `rejected` verdict with a counted
veto vote on record). `plc22_steering_quorum` and the TypeScript
`steeringDecision` remain display previews only (`preview_only: true`,
`verdict_source: approval_quorum_evaluate`); neither gates a decision
before or beside the engine, and meeting attendance is a presence
record, not a second quorum calculator.


## Activation, relations and board reconciliation (12085)

One activation contract governs every surface. A project is created as a
draft, always, server-side: `status: "active"` at creation is refused by
the API schema and again by the `projects_activation_guard` trigger, and
the general project edit cannot move a project to `active` either. The
only door that activates is the initiation activation decision
(`plc22_initiation_activate`, Sponsor or PMO after approval, no Admin
bypass), which sets the transaction-local flag the trigger requires.
`is_active` is derived from that decision alone
(`is_active = status = 'active'`, written by the trigger), and the
switcher/picker, the PMO board rollup, the project list/detail JSON and
the PMO metrics/reports all read the same contract
(`project_is_activated`). An approved-but-inactive project therefore
never appears as an active row in the switcher, board, search (which
carries no project group) or reports; after activation it appears under
the same project id, by membership. List and detail carry the same
`status`, `is_active` and `activation_state`. Existing data was corrected
once by the migration: the seeded operational `program` project is
recorded active, an approved-inactive package's project is draft, and
every `is_active` was re-derived from `status`.

A PLC stage, WBS package or milestone record links to its project
through the one relations registry (`entity_kinds` + `link_types` +
`record_links`): `POST /pmo/plc-creation/relations/link`
(`plc_project_relation_link`) refuses a record of another project and a
caller who may not view the project, pins the evidence (record) version
in the link, and a changed evidence version returns
`re_review_required` instead of keeping a stale pin. A repeated link
request creates no second link.

A gate decision is saved by the existing `pmo_stage_gate_decide` door
through `POST /pmo/plc-creation/gate-decisions`
(`plc_gate_decision_record`); its event is emitted to the one automation
intake (`automation_emit_event`) in the same transaction, through the
transactional outbox when it is on, under the canonical occurrence
`gate-decision:<id>`. Redelivery
(`POST /pmo/plc-creation/gate-decisions/{id}/redeliver`) re-emits the
same occurrence, so no task or notification repeats, and a failing
consumer is caught in a subtransaction so it never duplicates, hides or
reverses the saved decision. No second engine, queue or dedupe store.

The PMO board and detail reconcile under one explicit contract:
`GET /portfolio/rollup` and `GET /project-portfolios/rollup` accept
`ref_date` and `definition_version`, resolve them once, pass the
reference date to the rollup door as a value (never NULL), and answer
with `ref_date`, `definition_version` and a `reconciliation` object
naming the requested version, any `difference_reason`, and
`excluded_projects` with the reason each visible project is not a board
row (`not_activated:<status>` or `no_sites_in_scope`).
`pmo_metrics_compute` counts activated projects only and returns the
same fields, so for the same user, membership, date and definition
version the board number and the detail number are the same number, or
the difference is declared in the answer itself.
