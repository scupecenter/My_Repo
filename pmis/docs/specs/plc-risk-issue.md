# PLC risk/issue contract (carrier #3869)

Status: rule slice plus doors/surfaces slice landed in this carrier;
SQL-door enforcement and the writing doors follow in the same carrier
in waves. The API doors below are preview/read only and write
nothing.
No new PR, no closure, no force, no migration in this slice — no
migration number is claimed or collided with here. No completion
claim: the 140 PLC items and 72 acceptance tests are reconciled item
by item in the Master PLC tab; this slice proves the risk rules only,
and operational acceptance stays 0/72 until full green CI and
exact-head audit PASS on a merged carrier.

## Ownership

#3869 owns the cross-project risk layer (9794, 9924): responses,
aggregation, exposure trend, appetite and reserve. PLC (#3916) owns
the life-cycle template/version and the per-project copy and consumes
this contract; there is no second risk register and no second score
calculator — score and band come from `pmo-risk.rules.ts` and the
database rule it documents (0780). WBS stays in #3873, finance in
#3914, change/closure in #3915, notifications in #3889 as a contract
only. AI/Ask is proposal + diff + draft only; no write outside the
system in the first release.

## Rules proved here

1. Context and links (PLC-078): every PLC risk carries one project,
   one PLC version, one stage and optionally one WBS package. A link
   into another project, PLC version, stage or package refuses
   server-side; row version, content version, baseline and snapshot
   stay distinct, and a stale row version stops the write instead of
   overwriting a human edit.
2. Realised risk becomes an Issue (PLC-078): evidence of occurrence,
   a named issue owner and due date, current permission checked at
   apply time (withdrawn permission refuses with no write), and a
   deterministic idempotency key so a retried realisation creates
   the issue once. The original risk link is preserved and never
   rewritten; a second issue and realising a closed risk both refuse.
3. Closure by verification only (PLC-078): resolve first, then a
   verifier who is not the resolver verifies with evidence dated on
   or after the resolution. Residual risk is reassessed at closure
   and stays visible; a still-critical residual keeps the issue open
   and escalates instead of closing.
4. Gate package (PLC-023, PLC-025): an open high or critical risk
   blocks its stage gate unless a reasoned, scoped, owned and
   expiring exception covers it — visibly, never silently. No
   exception exists for safety or technical acceptance, an expired
   exception blocks again, and an overdue response escalates before
   the gate. High and critical risks need at least one response with
   an owner and a due date; no risk or response without an owner.
5. AI/Ask: proposal + diff + draft only, every claim sourced or
   labelled inference. There is no AI door to realise, close,
   approve, activate, send, delete, grant permission or write
   outside the system.

## Doors and surfaces (this wave)

One door catalogue (`plc-risk-doors.ts`) names every way the rules
may be reached, so API, web, mobile, dashboard, report, Ask and
external-read surfaces cannot drift apart. Each door names its PLC
items, its permission, its surfaces, its actor kinds and its audit
event, and every door in this wave is preview/read only
(`writes: false`):

- `POST /pmo/risks/plc/gate-assessment` (risks view): gate verdict
  plus dashboard rows (PLC-023, PLC-025, PLC-129);
- `POST /pmo/risks/plc/realise-preview` (risks edit): the issue a
  realised risk would create, original link and idempotency key
  preserved (PLC-078);
- `POST /pmo/risks/plc/close-preview` (risks edit): closure by
  verification, residual risk reassessed and visible (PLC-078);
- `POST /pmo/risks/plc/ai-proposal` (risks view): AI/Ask proposal +
  diff + draft only, sourced or labelled inference (PLC-106..116).

Current permission is re-checked on every call from the caller's
risks regions; membership alone grants nothing, and a refused rule
answers 422 with the reason instead of writing. Full door settings
are explicit with unknown keys refused; the AI, external-read,
export, sensitive-export and notification doors are off by default
until an admin enables them, and the stored-settings switch lands
with the SQL wave. External actors are read-only in the first
release and no door writes outside the system.

Surface rows carry project, PLC version, stage and WBS package by
reference on every surface (PLC-132), never as a parallel copy of
the truth; sensitive evidence is masked without
`plc.risk.read_sensitive` (PLC-134), residual risk stays visible,
and dashboard rows read blocking, then overdue, then excepted
(PLC-129). Mobile/Connect/field is a full read surface, but offline
it is encrypted, expiring drafts and evidence only — no offline
realisation, closure or gate decision, and sync revalidates version
and current permission first (PLC-131, PLC-136..138). Risk events
are one deterministic contract event with one audit record;
notifications are emitted as a contract only and #3889 owns sending
with dedupe per recipient/root/channel/template (PLC-082, PLC-090,
PLC-130). The web shapes these rows in `lib/pmoRisk.ts` without
recomputing any verdict, score or band.

Still owed in this carrier, in waves: the writing SQL doors and
their tables/RLS/grants behind the same permission names, stored
door settings, the web/mobile screens that call these doors, and
full green CI plus exact-head audit on a merged carrier before any
operational-acceptance claim.

## Writing doors, stored settings and screen (9924, same carrier)

Status update: the SQL writing doors, stored settings and web screen
now land in this carrier; the preview doors above stay preview-only.
No new PR, no closure, no force, no new migration number — the tables
and functions extend migration 9924 and its byte-identical mirror.

- Stored settings `pmo.risk.plc`: nine explicit boolean switches with
  the same defaults as `plc-risk-doors.ts` (gate/realise/close/mobile
  draft on; AI, external-read, export, sensitive export and
  notification emit off), declared in the settings registry, saved
  only by `admin.settings` with a reason, an optimistic version and an
  audit row; unknown or non-boolean keys refuse.
- Tables `plc_risk_links`, `plc_risk_exceptions`, `plc_risk_events`
  with forced RLS, the workflow backstop trigger, definer/reset grants
  and no direct app-table access. One link carries one project, one
  PLC version, one stage and an optional WBS package by reference;
  context is immutable after creation and a mismatched save refuses.
- Writing functions `plc_risk_link_save`, `plc_risk_realise`,
  `plc_risk_close_by_verification`, `plc_risk_exception_save` and the
  read `plc_risk_links_json` re-check at apply time: signed-in actor,
  current risks regions passed from the caller's current permission
  (withdrawn permission refuses with no write), stored switch, reason,
  optimistic row version, owner, evidence, dates, resolver/verifier
  separation, residual-critical refusal and no safety or
  technical-acceptance exception. Realisation is idempotent on the
  deterministic key; a second issue refuses and the original link is
  kept. Every transition writes one event and one audit row.
- API: `GET/PUT /pmo/risks/plc/settings`, `GET/POST
  /pmo/risks/plc/links`, `POST /pmo/risks/plc/realise`, `POST
  /pmo/risks/plc/close`, `POST /pmo/risks/plc/exceptions`, recorded in
  OpenAPI. Web: the PLC risk doors card on `/pmo/risks` shows the
  stored switches and stored links with context and residual band.
- Register binding (same carrier, 9924): `plc_risk_register_bind`
  binds one PLC link to the one current, not voided Risks register
  record inside the caller's current risks regions — immutable once
  made (same entity idempotent, different refuses), one register
  entity to at most one PLC link, a rated record disagreeing on
  probability/impact refuses so the risk never carries two scores,
  and realise/close re-check the bound record is still current and
  in-region. The links read carries the live register code, status,
  score and band (never the statement) and whether the bound version
  is still current; the web card shows it. API:
  `POST /pmo/risks/plc/register-bind`, recorded in OpenAPI.
- Still owed in this carrier and elsewhere: frozen gate package in
  #3916/#3871, mobile/Connect screens,
  dashboard/report/Ask surfaces at their owners, notification sending
  in #3889, then checking, exact-head audit and merging. No
  completion claim: PLC acceptance stays 0/72 and PLC items 0/140
  complete until full green CI and exact-head audit PASS on a merged
  carrier.

## Project-initiation Risk/Issue plan (2026-12-14)

`initiation-risk.rules.ts` (same pmo-risk home, no parallel register):
completeness verdict for the Risk/Issue plan on the initiation card —
appetite level with exposure/critical ceilings checked through the
existing `appetiteCheck`, plan owner and issue-escalation owner, top
risks (band from the one `plcRiskBand` calculator) each owned, high/
critical responses owned and dated, next review date. Mandatory vs
optional is settings-driven (`plan_required`, `min_top_risks`,
`require_within_appetite`, `require_response_for_high`, cadence;
unknown keys refuse). Relations are by reference: initiation card,
project, PLC stage/gate; the verdict projects one PMO/Dashboard row and
deterministic automation triggers (ready/blocked, review due) with
audit events — sending stays with the centralized notifications unit.
Permissions: `pmo.risk.initiation.view/edit/review/approve`, settings
under `admin.settings`.

AI draft for the plan or a risk/issue record: target place/ref, values,
attributes, relations, owner, dates, dependencies, evidence, per-field
sources (or labelled inference) and a diff against the current record;
deterministic idempotency key; review/approve re-check current
permission, AI can never decide, approver differs from proposer, stale
base version refuses, no official record/commitment/sending before
approval (`assertInitiationRiskDraftApproved`), undo returns the revert
patch with its audit event. AI drafts are off by default in settings.

## Initiation RAID, roles and governed AI draft (INIT-04/INIT-AI, decisions 318-320)
- `POST /pmo/risks/plc/initiation-assessment`: plan + RAID (assumptions,
  constraints, external dependencies) + role holders, preview only under
  the caller's risks view regions; invalidated assumption, unconfirmed
  external dependency, overdue dependency and materialised risk without
  its Issue link block; PMO/Dashboard row and deduped triggers emitted.
- `POST /pmo/risks/plc/roles`: one role matrix per project — Users Admin,
  Steering Board, Executive/Sponsor, PMO Controlling (above PM, never
  overriding Sponsor/Board, Assurance or independent Acceptance), PM
  inside stage tolerances with Work Package team, Senior User
  (benefits/acceptance), Senior Supplier (feasibility/resources/quality),
  independent Assurance, engineers, Quality, Finance, Acceptance,
  Operations, Contractor. Assurance/Acceptance holders must be
  independent of PM/PMO.
- `POST /pmo/risks/plc/initiation-ai-draft`: draft only under the
  caller's own permission/membership/region scope, gated by the stored
  PLC AI switch, sources+diff per field, Review/Approve roles named;
  AI never approves, submits, sends, activates or commits.
