# PMO governance: delegation limits, tolerances, NPV/IRR, red-status narrative

Migration 9922, settings `pmo.governance`, off by default. The explicit programme entity already
exists (9690) and is not rebuilt; this adds the governance layer around it.

- **Financial delegation limits** (`pmo_delegation_limits`): role and/or holder, category
  (expenditure, contract, change, contingency draw, write-off, procurement), limit amount and
  currency, per-transaction flag, second-approval threshold, validity window, status.
  `pmo_delegation_check` answers allowed / second approval required for an amount today.
- **Management by exception** (`pmo_tolerances`): per portfolio/programme/project/stage and
  dimension (cost, schedule, scope, benefit, risk, quality) a percent, days or amount tolerance
  with the escalation role. `pmo_tolerance_check` compares a variance against the stored tolerance,
  else the settings defaults, and flags the exception to escalate.
- **Investment appraisal** (`pmo_investment_appraisals`): periodic cash flows, discount rate,
  computed NPV (`pmo_npv`), IRR by bisection (`pmo_irr`), payback period, hurdle-rate comparison
  and a recommendation. Settings carry the default discount and hurdle rates.
- **Mandatory red narrative** (`pmo_status_reports`): overall and per-dimension RAG; when any
  dimension is red and `require_red_narrative` is on, the narrative (configured minimum length),
  the recovery plan and the decision needed are all required.
- Writes need admin.settings edit, a reason, and are audited; while off, every function answers
  `not_found`. The admin only chooses, activates and adds data.
