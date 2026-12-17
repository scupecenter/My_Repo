# Steering committee (item 11, migration 12340)

The steering committee is a real entity and the highest approval authority,
two-way, from Business Case onward. It supersedes the historical
"no committee entity" mapping for collective decisions: policy links remain a
report (#3980), the committee itself decides here.

## Members and roles
Registered users only: `chair`, `member`, `sponsor`, `pmo_secretary`
(secretary/rapporteur), `presenter` (project manager), `observer` (no vote).
Each membership carries a term (`term_start`/`term_end`), an optional
alternate, an optional time-boxed delegate, and a conflict-of-interest
declaration. An expired or suspended membership cannot vote and cannot be
represented; the follow-up tick warns before expiry and after it.

## Inbox and evidence
Submissions: business case, charter, plan, report, risk, change, PMBOK gate,
PRINCE2 gate, document, other — per project and/or party. Every submission
pins an evidence pack: documents, reports, plans, Charter, risks, changes and
gates, each with kind, ref (`slot:`/`record:` vocabulary), version label and
SHA-256 fingerprint. The pack fingerprint binds the decision to the exact
versions seen.

## Chain (two-way)
Presenter → PMO review → sponsor review (when settings require it) →
committee. Each level can pass, return to the presenter with a note, or give
advice. The committee outcome returns to presenter, PMO and sponsor as
decision, conditions, tasks and directions with owners and due dates.

## Voting and decision
Live quorum over voting seats (chair + members; sponsor/secretary vote only
when settings say so). Default best practice: 50% of seats, minimum 2, chair
required. An alternate or a delegate inside the delegation window represents
the member's seat — one seat, one vote. Conflict-of-interest declaration is
required by default; recusal does not count toward quorum. Outcomes:
`approved`, `approved_with_conditions`, `rejected`, `advice`, `deferred`.
Approval/rejection must be supported by the votes; conditional approval
requires conditions. The chair records and signs the decision and the
minutes; both fingerprints include the evidence-pack fingerprint and the
votes snapshot.

## Conditions, tasks, escalation, closure
Conditions/tasks/directions are generated from the decision with owner and
due date, notified centrally, reminded before due, marked overdue, then
escalated to chair and PMO secretary. Closing requires an evidence note;
closing the last open action closes the decision and notifies chair, PMO and
presenter.

## Evidence change after decision
Replacing or revoking evidence after a decision suspends the decision,
clears the votes and re-presents the submission at committee stage. A changed
pack never inherits a decision; `GET /steering-committee/submissions/{id}/verify`
recomputes the pack fingerprint and reports validity.

## Settings
Flexible per committee / project / party / decision kind over the global
`steering.committee` defaults: enabled, quorum %, quorum minimum, chair in
quorum, sponsor/secretary voting, PMO review, sponsor review, COI
declaration, delegation, alternate, decision and condition due days,
reminder and escalation days, membership warning days, sign decision, sign
minutes, notify members, show on mobile. Scope priority: global < committee
< project/party < decision kind.

## Surfaces
- API: `GET/PUT /steering-committee`, `PUT /steering-committee/settings`,
  `POST /steering-committee/submissions`, `.../{id}/review`, `.../{id}/vote`,
  `.../{id}/decide` (step-up), `.../{id}/evidence`, `GET .../{id}/verify`,
  `POST /steering-committee/actions/{id}/close`, `POST /steering-committee/tick`.
- Web: `/pmo/steering-committee` unified screen (members, inbox, evidence
  versions/fingerprints, live quorum, voting, decision, conditions, history).
- Relations/triggers: submission → inbox + notification to the next level;
  review pass → next level notified; quorum votes → chair decision; decision
  → actions + notification to presenter/PMO/sponsor/members; condition due →
  reminder/overdue/escalation; membership expiry → warning + vote refusal;
  evidence change → decision suspended + re-presentation. Every act is
  audited and appended to `steering_events` (append-only).

## Decision rights, quorum engine, embeds (no parallel engine)
Verified live 2026-12-17: stage gates + decision rights (#3871, merged) own
gate `go/kill/hold/recycle` decisions and PMO-type decision rights; the quorum
engine (#3528, migrations 9120/9124, merged) owns n-of-m counting when a
quorum policy is attached; the generic approval engine (#1948, open) owns
generic approval stages; committee policy links (#3980, open) own the policy
link report; signed embeds (#3953, open) own read-only executive embeds.
This committee therefore builds only the part with no carrier: committee
membership/term/alternate/delegate/COI, PMO completeness and delegation
escalation, pinned evidence, signed decision/minutes, conditions and
follow-up. When a submission carries `quorum_policy_id`, each
approve/reject/abstain vote is mirrored into the one quorum engine (area
`steering_committee`, subject `steering_submission`, round = submission
version); advice/recuse stay committee records. The Sham committee screen is
the sole decision place: notifications and external embeds carry an alert and
a link only, never a vote; a signed decision may be embedded read-only for
executives through the report-embed carrier.

## Two-way decision, one-way reporting
PMO <-> committee is two-way for the decision: PMO verifies file completeness
(document version, deviation summary, risks, options, recommendation, pinned
evidence) and raises only what exceeds its delegation, with the basis
recorded; deficiencies return to the presenter before voting. The decision
returns to the raising level linked to the submission (`returned_to_id`), and
condition closure is visible back in PMO. Reports and alerts are one-way.
The committee is the highest decision within its delegation; it does not
manage execution — conditions/tasks are handed back to their owners and PMO,
and the committee follows closure evidence only.

## Outcomes
`approved`, `approved_with_conditions`, `rejected`, `returned` (send back for
completion), `advice` (non-binding recommendation: no execution work, never
activates a project), `deferred`. A repeated decision event with the same
idempotency key creates one decision and one set of tasks.

## Continuous levels and the approval stamp
Approval levels are continuous and visible at every level below:
presenter -> PMO -> sponsor -> steering committee, each with its state on the
screen payload (`levels`). The committee manages the document and its
approval through the system: the lower level sees the approval stamp
(`approval_stamp`: approved by the steering committee, outcome, signed date,
decision and evidence-pack fingerprints, pack still valid) on the exact
document version approved. Topics flow with inputs (evidence pack, brief),
outputs (decision, conditions, minutes) and one communication channel
(central notifications with a link to the committee screen).

## Acceptance journey (per level)
Start case: a change that exceeds PMO delegation. For each level — raise,
appear in the next inbox, act, return, status and approving body visible
below, automatic effect, notification channel with link:
1. Presenter raises the change with pinned evidence version; it appears in
   the PMO inbox; PMO is notified with a link.
2. PMO verifies completeness; deficiencies return before voting; a complete
   file passes to sponsor/committee and the level state shows `passed`.
3. Committee votes only with authority and quorum (unauthorised or
   below-quorum votes/decisions are refused; an executive reader/observer
   cannot vote).
4. Conditional approval signs decision + minutes on the same evidence
   version; a repeated decision event yields exactly one condition task;
   the stamp reads "Approved by the Steering Committee" at the lower level.
5. A recommendation (`advice`) returns non-binding with no task and no
   project activation.
6. The condition owner closes with evidence; closure is visible in PMO and
   the decision closes; tampering with the evidence version invalidates the
   stamp and suspends the decision instead of inheriting it.
