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

Veto (settings-driven, activation only): `veto_enabled`, `veto_roles`
(default chair only), `veto_delegable` (default false — the seat holder
vetoes personally), `veto_requires_note` (default true) and
`veto_override_pct` (default null = never overridden; otherwise a
weighted approval share at or above it overrides). A cast veto counts
toward quorum, blocks `approved` and `approved_with_conditions`
(`veto_blocks_approval` in the rules and the SQL decide door) and
supports `rejected`; a veto-only seat (for example a sponsor added to
`veto_roles`) may veto without gaining an ordinary vote. Loosening any
veto setting at a lower scope needs the time-boxed exception path.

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
- Web: `/steering-committee` unified screen (its own side-menu entry above PMO; the old `/pmo/steering-committee` address redirects here) (members, inbox, evidence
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
version); advice/recuse stay committee records. The committee screen is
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

## Worked acceptance example (site go-live date change)
A site go-live date change exceeds the project manager's delegation. The PM
raises the plan version with impact (deviation), alternatives (options) and a
recommendation; PMO triages completeness and raises only the exception;
the committee decides one decision file with quorum, authority and reason on
the reviewed version. Below, the stamp reads approved by the steering
committee for that same version, while a recommendation is shown as a
recommendation, not an approval. PMO and PM acknowledge receipt
(`steering_acknowledge`; acknowledgement opens the record, approves nothing).
Conditions become work packages/tasks with owner, due date, the same-version
pack fingerprint, an optional PMIS task reference (existing task owner, no
parallel engine) and closing evidence returning to the same decision.
Baseline change goes through the change request reference with the previous
baseline preserved (`baseline_ref` / `previous_baseline_ref` /
`change_request_ref`, linking the pmo-baseline interface on main). An alert
opens the record; it never approves. If execution exceeds delegation again,
`steering_escalate` re-enters a linked submission through PMO completeness.
Acceptance: one decision; attribution to the committee on the same version;
one task per condition on a repeated event; previous baseline preserved;
closure returns to the same decision.

## Async voting round, response register, decision effect
No in-person meeting is required: `meeting_mode` is a setting (`async`
default, `virtual`, `hybrid`). A voting round has a declared
`voting_deadline` on the same file version; the follow-up tick closes a round
that expires without quorum as `undecided` — no approval, no activation, and
no response counts as neither approval nor abstention. Re-presentation is a
new round/escalation on the gate path (#3871 gates, #3528 quorum).
Approval/rejection responses (votes + decision) are separated in the
committee register from opinion/recommendation/notification rows
(`steering_responses`, linked to the gate): each kind returns to PMO and PM
by its type, and opinion/recommendation/notification never enters quorum and
never changes a document or baseline. Decision effect links the decision
register to the existing PMIS task owner: one task per condition with owner,
due date, same-version link and closing evidence in the register.

## Full automation (no manual intermediate step)
Settings (`steering.committee.automation`, all on by default) and triggers
drive every intermediate step: auto-triage of PMO completeness (complete file
raised to sponsor/committee, deficiencies auto-returned), automatic
notification with link at each level, voting deadline and automatic round
closure as `undecided` without quorum, escalation, task/work-package
generation from the signed decision, follow-up reminders/overdue/escalation,
automatic decision closure when the last condition closes, and exception
re-escalation as a linked submission. `steering_automation_run()` (the tick
endpoint, schedulable by the existing jobs system) runs triage + follow-up;
a vote trigger notifies the chair the moment quorum is reached. Humans act
only at decision points: casting a vote, the chair recording the signed
decision, and the condition owner supplying closing evidence.
Acceptance journey with no manual intermediate step: submit complete change
-> automation raises it to committee and notifies -> members vote -> quorum
trigger notifies chair -> chair signs conditional decision -> tasks generated
automatically -> owner closes with evidence -> decision auto-closes and PMO
sees it; an expired round auto-closes undecided with no approval.

## Trust control link (items 24, batch A interface)
Document control, fingerprints and the trust items enter the committee and
everywhere else: Business Case, plans and every approved document carry
version + SHA-256, and their approval enters the one trust policy and
evidence register with fingerprint, signature, verification and
revoke/replace semantics. The policy/evidence-register core is batch A in
#1536 (currently blocked by a GitHub 403, documented in batch-a.md); this
committee builds no parallel register, policy engine or key. It links to the
documented interface: assurance level 0-3 in settings (default 1: internal
seal + re-authentication step-up on the signed decision), scope
type/project/party on every trust event, and a catalogue-conforming
`trust_event` (`steering.decision.signed`) stored on the decision with the
evidence-pack, decision and minutes fingerprints for the batch-A register to
consume. Revoke/replace of evidence suspends the decision (item 5 semantics);
`GET .../verify` returns the trust block and validity. Acceptance visible
below: approved by the steering committee on the same document version,
verifiable by fingerprint.

## Connect bridge (batch E): formal meeting + external decision alert

The decision file and its quorum round link to **one optional formal Connect
meeting** (`steering_meeting_links`, one active link per submission + voting
round, bound to the evidence-pack fingerprint at link time):

- Schedule: `POST /steering-committee/submissions/{id}/connect-meeting`
  (chair, PMO secretary or admin; reason required; committee stage only).
  The admin/chair enters the data — start, optional end (else the settings
  duration), provider (`none|zoom|google_meet|teams|other`), https join
  link, location — and the meeting is created through the one Connect door
  (`meeting_create`), so Connect notifications, audit and settings govern it.
  Repeated calls and repeated idempotency keys return the existing meeting;
  `replace: true` cancels the old link/meeting and schedules a new one.
- Participants are built by the door from exactly the entitled circle:
  active members in term, the presenter, and alternates/delegates of voting
  seats (observers optional; sponsor/presenter/observers/alternates are
  settings). The caller cannot name participants, and a database guard
  refuses adding anyone outside the entitled circle (or the organizer) to a
  linked meeting later — the bridge never widens who can read the file. The
  meeting body carries alert + link only, never the brief or evidence.
- **Vote without meeting**: voting and deciding never require the meeting,
  in any `meeting_mode`, whether it is absent, cancelled (cancellation in
  Connect unlinks the round automatically) or finished. `meeting_required`
  is locked `false` in settings validation and in the resolved config.
- **Minutes are evidence, not approval**: minutes written in Connect are
  captured automatically by fingerprint into the link and the append-only
  event register (`meeting_minutes_evidence`, `evidence_only: true`,
  `counts_in_quorum: false`, `approval: false`), or on demand through
  `POST .../connect-meeting/minutes-capture` (idempotent). Capture never
  changes the stage, a vote, a decision or a task, and never rewrites the
  signed decision minutes. A linked meeting also refuses Connect
  meeting-decisions in the database, so the signed steering decision stays
  the sole decision record and its conditions/tasks are generated once —
  no duplicate decision, no duplicate task.
- Evidence change after a decision starts a new voting round and supersedes
  the old meeting link; a changed pack never inherits the meeting or the
  decision. The screen payload (`connect_bridge`) shows the meeting, round,
  pack currency, minutes fingerprint and alert state; the join link is shown
  only to the entitled circle or the organizer, and minutes text is never
  included.

The **decision event exits to the external framework channels** as alert +
link only:

- On the signed decision, one alert ledger row per decision
  (`steering_connect_alerts`) emits one framework delivery per active
  destination listening to the new `steering_decision` event — webhook,
  email, chat (Slack/Teams incoming webhook; the chat allowlist now includes
  `steering_decision`), WhatsApp/SMS/Telegram and custom channels, through
  the one outbound engine. Payload: event, title with outcome, ids, link,
  time, `alert_only: true`. No rationale, minutes, evidence, amount or
  recipient leaves the system. In-app alerts keep the central notification
  path with a link carrying submission + decision ids.
- Activation only: the admin enters the destination/channel data (URL or
  address, secret/key, templates) in outbound settings, selects
  `steering_decision`, and switches the destination, channel and outbound
  master switch on. While any of them is off, the alert stays pending and
  the follow-up tick (`steering_connect_alerts_retry`, bounded by
  `alert_retry_days`, default 7) emits it once they are on — exactly once
  per destination, including destinations activated after the decision.
  A delivery failure never blocks or rolls back the signed decision.
- A decision suspended before emission never alerts externally; one
  suspended after emission sends exactly one correction alert
  (`outcome: suspended`) on the same event to the same destinations.

Settings (`steering.committee.connect_bridge`, scoped per committee /
project / party / decision kind over global defaults, leaf-merged):
`enabled`, `allow_formal_meeting`, `meeting_required` (locked false),
`default_provider`, `meeting_duration_minutes`, `invite_presenter`,
`invite_sponsor`, `invite_observers`, `invite_alternates_delegates`,
`minutes_as_evidence`, `decision_alert_enabled`, `external_alert_enabled`,
`alert_payload` (locked `alert_link_only`), `alert_retry_days`. Defaults
are complete and on; the framework switches remain the admin's activation.

Acceptance: schedule a formal meeting for a quorum round (one meeting on
repeat, entitled participants only, outsider addition refused, Connect
meeting-decision refused); vote and decide with no meeting at all; write
minutes in Connect and see the evidence fingerprint captured with no stage,
vote, decision or task change; sign a decision with a chat/webhook/email
destination listening to `steering_decision` and receive exactly one
alert + link per destination (repeat decision event: still one decision,
one task set, one delivery per destination); activate the destination
after the decision and receive the pending alert from the tick; suspend the
decision and receive one correction alert.

Admin channel/event selection and the one dedup identity (acceptance audit
E/X3): `connect_bridge.alert_channels` (webhook, email, chat, whatsapp,
sms, telegram, custom; default all) and `connect_bridge.alert_events`
(`steering_decision`, `steering_decision_suspended`; default both) are
admin settings on the committee screen, saved through the settings door
(admin + step-up + reason). Emission respects both selections on top of the
destination's own event list and the framework switches. Every alert
carries `dedupe_key` (`steering_decision:{decision_id}`, correction
`steering_decision_suspended:{decision_id}`) and `event_id` in the payload:
that key is the single dedup identity across Teams, Slack, Zoom,
SharePoint/OneDrive and calendar consumers — a program that already
delivered under it never emits the decision again, and no program builds
its own decision trigger for a steering decision. In particular, a
steering-linked formal meeting refuses Connect meeting-decisions in the
database, so meeting-decision triggers in other batches can never fire for
a steering decision; the signed steering decision exits once, here, through
the framework. One failing destination never blocks the others: its
failure is recorded on the ledger and retried within the bounded window
while the remaining channels deliver.

## Completion (2026-12-17): delegation, effects, Connect, delivery
- Delegation is computed, never claimed: amount/schedule delta against the
  `delegation` settings (default PMO schedule limit 14 days) capped by the
  central `approvals.limits` register; within delegation the file stays with
  PMO (`within_delegation`, invisible to the committee), over it the excess
  is calculated on the file (e.g. +30 days = 16 over). Stage gates
  (`gate_pmbok`, `gate_prince2`) are higher approval by default
  (`kinds_always_committee`), so a gate submission reaches the committee
  even with no amount/schedule delta; an admin may change the list and the
  PMO schedule limit from the committee settings screen.
- Settings resolve global < party < portfolio < committee < project <
  decision kind < role, each key with its source layer visible; a narrower
  layer may only tighten — loosening needs an expiring exception with a
  second approver and a reason, and an expired exception is ignored. The
  resolved snapshot is frozen on the submission, voting round and decision;
  every settings write is historised. Chair weight, tie-break, vice-chair,
  self-approval prevention (break-glass with an independent second
  approver), structural presenter conflict, alternate/delegate value and
  kind caps with immediate revocation, and the assurance floor (0-3) are
  settings. Assurance >= 2 requires a verified e-sign proof on the same
  fingerprint or the decision fails closed; the signature label is
  `internal_seal` unless a digital proof verifies — a hash is never called
  a digital signature. The approval stamp exists for approvals only.
- Votes after the round deadline are refused; one tally function serves
  decide, the tick, the quorum trigger and the screen. Responses
  (opinion/recommendation/notification/info_request/info_reply) never enter
  quorum and never activate anything; an unacknowledged decision escalates
  after its ack deadline.
- Decision effects are idempotent (`decision_id:effect_kind`): each
  condition becomes exactly one PMIS task (linked or created on the
  configured task definition, owner in ball-in-court); an approved change
  creates one CCB change request + approval decision, preserves the
  previous baseline as superseded and refreezes the new one at the proposed
  date; escalation hands off to the next level. A failed effect is visible
  as `effect_delivery_failed` with reason, attempts, next retry and
  escalation — the decision stands, nothing is duplicated, and retry (tick
  or `POST .../effects/retry`) is safe. The decision never closes while an
  effect is undelivered.
- Connect bridge: `POST .../meeting` creates or links one Connect session
  from the file (agenda, frozen evidence, members with roles); async voting
  needs no meeting. Minutes are narrative evidence synced onto the file —
  never a second decision or quorum — and editing them after freeze breaks
  the pack and suspends/re-presents like any evidence change.
- Notifications follow event x role x party channel settings with a
  delivery ledger (`steering_notifications`) and deep links
  (`?submission=<id>`); in-app delivery is real, external channels are
  recorded `pending_external` until the external carrier lands. Decision
  events always include in-app.
- `steering_events` is append-only and hash-chained (sequence, previous
  hash, dedupe key); `GET .../export` returns the file, decision, effects,
  delivery ledger and the chain with its verification result. Evidence
  fingerprints are computed server-side when document text is supplied.
- The automation tick is scheduled server-side (hourly jobs step, registry
  code `steering_committee`); every deadline comes from the frozen
  snapshot and every automation flag gates its own behaviour. The manual
  tick endpoint is run-now only.


## Committee report, risk escalation and decision follow-up (DIRECT-ACT-27)

The unified screen payload carries a live `report` computed in the database
from the same submissions, decisions and actions the actor may see
(`steering_can_see`): totals by stage and kind, decisions by outcome, open /
overdue / escalated / closed follow-up actions and overdue acknowledgements.
No counter is stored and no parallel register exists; selecting one submission
never narrows the report, and nothing outside the actor's scope is counted or
listed. The risk-escalation queue lists undecided risk submissions, escalated
submissions and out-of-delegation submissions carrying a risks summary, each
with its link back to the one decision place. The decision follow-up register
lists every open, overdue or escalated condition/task/direction with owner,
due date, decision outcome and submission link, ordered by due date; the
existing follow-up tick (reminders, overdue marking, escalation, closure with
evidence) remains the only engine that moves them. The screen renders the
report, both queues and live counts in Arabic and English; the activation
test also reports follow-up and risk-escalation readiness. Reports stay
one-way: reading the report never votes, decides or closes anything.

## Screen completion, activation test and clear (act25)

Every governance setting is editable on the committee screen in Arabic and
English, through the one settings door: per-field file completeness keys
(`completeness.evidence_pinned`, `deviation_summary`, `risks`, `options`,
`recommendation` — a switched-off field is not a deficiency in PMO review
or auto-triage, and dropping one at a lower scope is a named loosening),
every automation switch (`auto_triage`, `auto_notify`, `auto_close_round`,
`auto_escalate`, `auto_generate_tasks`, `auto_follow_up`,
`auto_close_decision`, `auto_escalate_exception`, `auto_re_present`,
`auto_ack_escalation`, `auto_effect_retry`, `auto_baseline_effect`),
`chair_weight`, `tie_break`, `max_voting_rounds`, `on_undecided`,
`prevent_self_approval`, `coi_structural_block`,
`nonbinding_requires_quorum` with `nonbinding_min_represented`,
`require_evidence_acceptance`, the `ack_deadline_days` and
`membership_warn_days` deadlines, and the eight server settings
`assurance_level`, `assurance_floor`, `vice_chair_can_decide`,
`baseline_effect_required`, `effect_max_attempts`, `effect_retry_minutes`,
`condition_task_def_id` and `condition_task_def_code` (empty task definition
means none). The global seed carries the `veto_*` and
completeness keys, and a missing-only backfill merges them into databases
seeded earlier without overwriting any existing value. The activation test
returns and the screen shows the real result, including `ok=false` with
reasons (`no_committee`, `no_enabled_committee`,
`enabled_committee_without_active_chair`). Clearing a committee from the
screen (`steering_committee_clear`, admin + step-up + reason) deletes its
scoped settings and disables it; only a committee with no submissions is
deleted outright, and historical submissions, decisions and evidence are
always kept. Disabling a committee (row or settings switch) mid-round
stops voting and deciding at once (`committee_disabled` in the SQL
vote/decide doors); an idempotent decide replay still returns the
already-recorded decision.
