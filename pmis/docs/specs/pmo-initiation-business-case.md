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
