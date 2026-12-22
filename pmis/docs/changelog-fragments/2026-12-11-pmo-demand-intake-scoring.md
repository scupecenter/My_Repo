## 2026-12-11: Project demand intake, scoring and funding decisions (PMO-02)
**Decisions**
- The requester does not decide their own request; decision and execution are for the System Admin only, and every step is recorded in the audit log.
- The PMO type is a setting only and blocks nothing: every feature and every setting is available with every type.
- Acceptance needs a scoring grade and a funding amount, and the total accepted funding may not exceed the funding ceiling when one is set.
**Added**
- Submitting a project request for a site (title, description, requested amount) with code `PMO-D-0001` and onwards, with withdrawal of the request before the decision.
- Weighted scoring: a grade from 0 to 5 per criterion, with the criteria and weights as settings on the Settings page (weights sum to 100), and the overall grade from 0 to 5.
- An accept, defer or reject decision with the reason stated, a funding amount not exceeding the requested amount, and a notification to the requester.
- What-if funding scenarios: a distribution computed on read — accepted requests are committed funding, then scored requests by grade until the level runs out — with each region team count from the capacity plan.
- The "Demands" page and the "Demand intake and scoring" settings page (type, criteria and weights, funding ceiling, scenarios).
- Three new tables (9612) with row-level protection and database doors, and the routes `/pmo-demands`, `/settings/pmo-demand` and `/pmo-funding-scenarios`.
**Open**
- The governance decision id is attached when present; the governance and quorum engine is not merged yet.
