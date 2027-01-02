# Project initiation: business case, feasibility, benefits, AI draft (#3864)

Single owner: this carrier (`pmo_business_cases`, migration 11624 expanded
in place, mirror byte-identical, no new migration number). The demand /
intake copy in the path carrier is a consumer only: it keeps
`requested_amount` and, on acceptance, `funding_amount`, and reads the
business case through `BUSINESS_CASE_CONSUMPTION_CONTRACT`
(`GET /pmo-business-cases`, `/{id}`, `/leakage-register`,
`/benefit-dashboard`). It stores no copy of options, assumptions, benefit
lines or sustainability metrics; that carrier is not modified here.

- Options and feasibility: at least two options including exactly one
  do-nothing, a recommendation, risks and rationale (existing), plus
  owned/dated assumptions, named funding (source, amount, currency,
  secured, tranche, available-from) covering the recommended option, and
  a seven-dimension feasibility pass (technical, commercial, financial,
  operational, legal, environmental, schedule) with evidence and
  conditions. `require_feasibility` / `require_funding` settings are off
  by default; when on, submit/approve refuse with named errors in the
  rules module and again in the database door.
- Benefit realization: every benefit line is a measure with unit,
  baseline value/date, target value/date (`planned` stays the expected
  value), owner and source. The PMO/dashboard read model
  (`benefit_dashboard`, `GET /pmo-business-cases/benefit-dashboard`)
  reports expected, realised and deviation per benefit and in total; a
  null expected value reports a null percentage, never zero.
- Versions and change: approval freezes `approved_baseline` (version,
  approver, time, full snapshot). A post-approval change is a
  `change_request` decide action with reference, reason, requester and a
  computed impact assessment (cost/benefit/funding deltas and percents,
  recommendation change); the baseline is preserved verbatim. Past the
  stored `change_materiality_pct` (default 10) or on a recommendation
  change, `gate_reaffirm` by someone other than the requester is required
  before the change is reaffirmed.
- Sustainability completion: a targeted metric now also needs an owner,
  a target date and an evidence reference, with review date and status;
  the ethics gate is unchanged. Report-side assembly stays in the Report
  Center carrier.
- AI draft (`pmo_ai_drafts`, same migration): drafting a business case, a
  plan or a document from authorised context only. A draft names its
  exact place, target, values, attributes, relations, owner, due date,
  evidence and sources (a source outside the authorised context is
  refused), and carries a field-level diff and the previous values.
  Creation is idempotent on (creator, idempotency key) with a content
  fingerprint; a replay returns the same draft, different content on the
  same key refuses. Review, approve (never the creator), reject, apply
  (only after approval) and undo are separate authorised, step-up,
  If-Match, audited acts. The draft itself commits, sends and approves
  nothing.

Checking, exact-head audit, CI, merging and operational acceptance remain
separate; no completion claim is made here.

## PMI-08 sustainability and ethics completion

On the same business case (no parallel engine, no second register):

- Code of conduct and declarations: a versioned code (version, effective
  date, owner, document reference) and periodic per-person declarations
  (person, role, code version, declared-at, due date, next-due from the
  configured cadence, conflict status, evidence). Overdue is computed
  with the configured grace days; every save is audited with actor,
  reason and before/after snapshot. Persons must exist (database guard).
- Conflicts: records with person, related party (supplier/user/
  organisation), description, declared flag, discovery source, severity,
  owner, status, escalation target/time, due date and decision.
  Undeclared conflicts are detected (undeclared record, a "none"
  declaration contradicted by a record, or a supplier assessor conflicted
  with that supplier), block submit/approve, and notify the escalation
  owner through the unified notifications engine within the configured
  escalation window/channels.
- Supplier criteria: defined criteria (key, label, category, weight —
  weights total 100 — threshold, unit, method, required) and assessments
  of existing suppliers (`external_parties`) with verdict, assessor,
  date, evidence and validity. Coverage is computed against the required
  criteria at the configured threshold; a failed assessment blocks.
- ESG metrics: category (environmental/social/governance/supplier),
  lifecycle stage, impact direction, measurement method, factor
  reference, period, unit, source, baseline/target, owner, dates,
  evidence and the gate decision. `by_category` aggregates the picture.
- Settings (all off/defaulted, stored guarded): `require_code_of_conduct`,
  `require_declarations`, `require_supplier_criteria`,
  `require_esg_classification`, declaration cadence/grace/minimum rate,
  supplier minimum coverage, conflict escalation days, ESG review
  cadence, pinned code version and notification channels.
- The server verdict carries `ethics_register`, the one auditable
  aggregate (declaration rate/overdue refs, undeclared/escalated
  conflicts, supplier coverage) that the sustainability report reads
  from this case; counts are never re-entered in the report.

Completion hardening (same carrier, no new PR): supplier criteria with
zero assessments refuse (`supplier_assessments_required`), a pass below
the criterion threshold (with its unit) refuses, declaration completeness
needs evidence and the configured minimum rate, the code needs an
effective date, open conflicts at a configured severity or inside the
escalation window must be escalated (owner + time) and notify the
escalation owner — else reviewer, else lead Sponsor, else Executive —
by in-app and, when configured, a deduped email row (sms/whatsapp stay
with the unified notification policy and personal preferences). ESG
classification needs period and a review date inside the review cadence;
`require_esg_categories` names indicator categories that must each carry
a classified metric, and the verdict `impact` list carries measured
deviation against baseline/target with unit, source, factor, method,
period and decision. Approval by a named lead Sponsor or Executive only,
never the creator and never the ethics reviewer who cleared. An approved
AI draft naming its case really applies the allowlisted sustainability
metrics / ethics register (server-side snapshot of the actual previous
values) and undo restores it; an approved case still changes only
through change request and gate reaffirmation. The panel edits the full
settings (cadence, grace, rates, escalation window, review cadence,
pinned code version, email channel, indicator categories) and updates an
existing case register by merging entries, never dropping stored ones.
