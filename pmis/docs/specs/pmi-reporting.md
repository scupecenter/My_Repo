# PMI/PRINCE2 reporting surfaces (topics 8/9/10, migration 12111)

Consumer of the Report Center, never a second engine: official templates
(business case, charter/initiation, highlight, checkpoint, exception,
end-stage, lessons, closure, sustainability) assemble from live runs of the
existing ready-report catalogue under the caller's grants, plus author
narratives. A section the caller cannot run is named missing.

- Exception reports require a tolerance reference and a decision reference;
  checkpoint/end-stage require a stage reference. References are carried to
  the governance/decision owners, never invented here.
- Sustainability is report-side only and single-sourced (PMI-08): the
  caller names `business_case_ref`; the server reads that one business
  case through its door and computes the ESG metrics (unit, source,
  factor, baseline/target, category) and the ethics aggregates
  (declaration rate/overdue, undeclared/escalated conflicts, supplier
  coverage, code version, by-category) from its register. Manual metrics
  or counts in the request are refused
  (`manual_sustainability_aggregates_refused`) while
  `sustainability_requires_business_case` is on (default); a missing or
  unreadable source is named (`business_case_ref_required` /
  `business_case_source_unavailable`), never invented. Declaration-rate
  and supplier-coverage thresholds are settings. No ESG store is created
  here and nothing is re-entered.
- Dedupe key = template + project + period + source definition versions;
  re-issuing the same report inside the window is a duplicate, not a copy.
  Delivery/scheduling stay with the existing schedule/notification carriers;
  `notify_channels`, Ask context and mobile visibility are settings.
- Settings `reports.pmi`, off by default, no template offered until enabled:
  `GET/PUT /reports/pmi/settings`, `POST /reports/pmi/assemble`.
- Surface: choosing the sustainability template in the Report Center panel
  shows the business-case reference (single source) and the narrative
  sections (site ESG picture, energy and carbon, actions and targets,
  code of conduct and declarations, conflict of interest, supplier
  criteria, life-cycle impact), plus admin settings for
  `sustainability_requires_factor_ref`,
  `sustainability_requires_business_case` and the declaration/supplier
  thresholds. Counts are not entered in the panel. The aggregate
  computation matches the owning carrier exactly (declaration cadence and
  grace, evidence-complete declarations, undeclared conflicts including a
  conflicted supplier assessor, escalation-due conflicts, supplier
  coverage/failed/below-threshold, zero assessments refused), reading the
  stored business-case settings through its door and only under the
  caller's business-case read permission (admin settings view or benefits
  register view); without it the source is named unavailable. Rates are
  percent, the same unit as the carrier. Metrics carry category,
  lifecycle stage, impact direction, method, period, decision and
  deviation against baseline/target; the summary carries the declarations
  due list and acceptance/closure/benefits links (case status, approval,
  go-live, PIR closure/verdict, benefit planned/realised) from the same
  case. Acceptance: a figure without unit/source/factor is named a
  problem, a complete sourced register assembles complete.
- Initiation reflection + acceptance/handover/benefits (project-initiation
  execution): `initiation` template reflects the upcoming gate (ref, due,
  readiness), steering-committee decision refs and quorum (present/required,
  judged server-side; `initiation_requires_quorum`, default on), benefit
  deviation computed from carried planned/actual with unit+source (flagged at
  `benefit_deviation_threshold_pct`, default 10), live risks/exceptions runs
  and the next checkpoint. `acceptance` (criteria total/met %, outstanding
  defects, sign-off ref required while `acceptance_requires_signoff`),
  `handover` (receiving owner, asset/document refs, follow-on) and
  `benefits_realisation` (sourced planned/actual lines with computed
  deviation) complete the acceptance→handover→closure→benefits chain in the
  same catalogue; closure also carries optional acceptance/benefits-forecast
  sections. Sustainability metrics may carry sourced baseline/target.
  Settings stay in `reports.pmi` (12111 door), off by default; no new table,
  permission or engine — figures are carried from their owners and judged
  here, live sections still run the existing catalogue under the caller.
