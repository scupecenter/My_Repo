# INIT-02 — Business Case, feasibility, Charter/Mandate, benefits (carrier #3864)

One unified business case per investment on the existing register
(migration 11624 expanded in place, mirror byte-identical, no new table,
no parallel Charter document, no second finance engine). The Charter/
Mandate is a generated view of the case. Duplicate live cases for one
project (else portfolio + title) are refused at the save door.

## Roles (decisions 317–320)

- Every project has a Sponsor; several may serve with exactly one lead,
  a deputy and scoped delegation. The lead Sponsor is accountable for the
  Business Case, signs the Charter, delegates authority to the PM inside
  the stated tolerances/financial limits, and owns benefits/gate checks
  and escalation by policy and board quorum.
- One Executive: board chair and Business Case owner.
- Senior User: benefits and acceptance. Senior Supplier: feasibility,
  resources and quality.
- A Controlling PMO governs above the PM and never overrides the Sponsor,
  the board or independent acceptance. Silence is never approval; the
  approver is never the creator (existing door rule).

## Rules proved here

Problem/opportunity and sourced assumptions; options incl. do-nothing,
cost/benefit/risk economics (NPV/IRR/ROI/payback/cost of delay),
sensitivity range and break-even benefit scale, tolerance/financial
verdict (within / escalate before commitment / stop until decision; the
commitment contract consuming these limits is #3914 plc-finance),
benefits leakage by cause with review cadence, gate re-review
(continue/conditional/stop), PIR clock, PMO dashboard summary with
duplicate detection. Settings `require_charter_mandate`,
`require_assumptions`, `sensitivity_pct`,
`benefit_review_cadence_months` are stored, guarded and off by default;
users/roles are the existing user ids with the existing permission
modules — no new permission key, no grant seeded.

## PMI-08 sustainability and ethics

Metrics carry category (environmental/social/governance/supplier),
value with unit, source and the decision informed, baseline/target,
threshold + direction with breach detection, and supplier criteria.
Ethics review carries conflicts declaration, reviewer, decision,
declaration due date (overdue escalates to the Sponsor) and code-of-
conduct acknowledgement; blocked stops approval. The report side
assembles in the Report Center carrier (#4015).

## AI/Ask

Fully Supporting, draft only: analysis and a Draft Business Case /
initiation package under the requesting user's own permissions, every
value sourced or explicitly unavailable (never invented), before/after
Diff per hunk, Review by Senior User/Senior Supplier/Controlling PMO and
Approve by Executive/lead Sponsor, idempotency and undo before approval.
AI never approves, submits, sends or activates.

Proof: `pmis/apps/api/test/pmo-business-case.test.ts` and
`PmoBusinessCasePanel.test.tsx`. Checking/merging/operational acceptance
are separate; no completion claim beyond edit-completed on this carrier.
