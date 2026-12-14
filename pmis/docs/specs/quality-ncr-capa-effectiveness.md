# Quality failure, NCR/CAPA effectiveness (0.15.11990, migration 11990)

Anchors PLC-022 (conditional pass), PLC-078 (QC/NCR relations), PLC-132
(QC surface context). The chain lives in the existing Quality register
(record types qc/itp/snag/ncr) — no parallel register, no second CAPA
engine, no duplicate of the separate NCR register carriers.

- Failed test/inspection -> non-conformance: `POST
  /registers/quality/records/{id}/ncr` raises the ONE `ncr` record of a
  failed approved QC/ITP inspection (`<code>-NCR`, `linked_record` =
  failed code, `failure_event_key` = the idempotency key of the event,
  severity/description/stage/activity/contractor carried, SLA due date
  from settings). A repeat call answers the existing NCR. One failure
  event, one record.
- Root cause -> corrective/preventive action -> owner -> due date live
  on the NCR record (migration 11990 fields), edited and approved
  through the normal register door and L1/L2 route; transitions notify
  the holders through the central notification engine.
- Retest: `POST .../reinspect` creates the linked re-inspection
  (Pending, `<code>-R<n>`); one open follow-up per failure, and a
  passed approved re-inspection closes the event to new follow-ups.
- Independent reviewer + effectiveness: `POST .../capa-close` verifies
  closure only with named evidence, a passed approved retest, an
  effectiveness check whose due date arrived, and a reviewer who is
  neither action owner nor raiser. A notification or an Ask answer
  never closes an NCR.
- Blocking: a critical open NCR blocks acceptance/readiness approval
  for its site (409 naming the NCR codes) while
  `critical_blocks_acceptance` is on — the gate/acceptance/contractor
  link (the contractor is the record external party).
- Settings `ui.features.quality_capa`: enabled, ncr_severities,
  sla_days per severity, critical_blocks_acceptance,
  independent_reviewer, effectiveness_days, recheck_required (seed in
  code and web; admin-edited through the ui-features door).
- Conditional pass (PLC-022): conditions carry owner, due date and
  closure evidence; open conditions stay visible to indicators/gates
  (`conditionalPassErrors`/`openConditions`).
- Surfaces: the same register records read in lists/exports/reports,
  AI record reading and mobile through the existing register doors;
  drawer buttons raise the NCR and verify CAPA closure.

## Project-initiation Quality/Acceptance plan (2026-12-14)

`initiation-quality.rules.ts` (same registers home, no parallel
register or second CAPA engine): completeness verdict for the
Quality/Acceptance plan on the initiation card — plan and acceptance
owners, measurable acceptance criteria each with owner, required
evidence, gate and requirement trace, QC/ITP checkpoints (hold points
warned when absent), declared NCR-opening severities checked against
the stored `quality_capa` settings through `severityOpensNcr`/
`capaDueDate`, and an effectiveness reviewer independent of plan and
acceptance owners before work starts. Mandatory vs optional is
settings-driven (`plan_required`, minima, measurable/independence
switches; unknown keys refuse). Relations are by reference: initiation
card, project, PLC stage/gate; the verdict projects one PMO/Dashboard
row and deterministic triggers (ready/blocked, declared NCR SLA) with
audit events — NCR raising, CAPA closure and sending stay with the
existing register and notification doors. Permissions:
`quality.initiation.view/edit/review/approve`, settings under
`admin.settings`.

AI draft for the plan or a quality/acceptance record: target place/ref,
values, attributes, relations, owner, dates, dependencies, evidence,
per-field sources (or labelled inference) and a diff; deterministic
idempotency key; review/approve re-check current permission, AI can
never decide, approver differs from proposer, stale base version
refuses, no official record/acceptance/NCR closure/sending before
approval (`assertInitiationQualityDraftApproved`), undo returns the
revert patch with its audit event. AI drafts are off by default.

## Initiation Quality/Acceptance, NCR report, roles and AI draft (INIT-05/PMI-02/INIT-AI, 318-320)
- `POST /registers/quality/initiation-assessment`: measurable criteria,
  QC checkpoints, NCR/CAPA path, role holders, acceptance gate
  (criteria+evidence, no blocking critical NCR, no open conditional
  condition), PMO/Dashboard row and triggers. Preview only under the
  caller's quality view scope.
- `GET /registers/quality/ncr-report`: region-scoped open/overdue/
  repeat NCR report by severity/site/contractor, with overdue and
  recurrence escalation from `quality_capa` settings
  (`overdue_escalation_days`, `recurrence_escalation_count`).
- `POST /registers/quality/roles`: role matrix 318-320 — Senior User
  benefits/acceptance, Senior Supplier feasibility/resources/quality,
  independent Assurance/Acceptance, Quality closes NCR only through
  CAPA effectiveness, Contractor never accepts or closes own work,
  PMO Controlling never overrides Sponsor/Board/Assurance/Acceptance.
- Settings: `quality_capa.ai_draft_enabled` off by default;
  `POST /registers/quality/initiation-ai-draft` is draft only under the
  caller's own permission/scope; AI never closes an NCR, accepts,
  approves, submits or sends.
