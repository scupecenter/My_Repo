# Risk appetite and reserve

Migration 9924, settings `pmo.risk.appetite`, off by default.

- **Appetite** (`pmo_risk_appetite`): per organization/portfolio/programme/project and category
  (overall, financial, schedule, safety, quality, compliance, reputation) an appetite level
  (averse to hungry), the appetite statement in English and Arabic, maximum exposure, maximum
  single-risk amount, maximum critical risks, approver and review date.
- **Reserve** (`pmo_risk_reserves`): contingency and management reserve per scope, from a basis
  amount and percent or an allocated amount, with owner and status. Draws
  (`pmo_risk_reserve_draws`) need a reason, never exceed the remaining reserve, and are audited.
- **Check** (`pmo_risk_appetite_check`): whether the current exposure and critical-risk count are
  inside appetite, the expected monetary value of the open risks (`pmo_risk_emv`), and whether the
  remaining reserve covers it, with the shortfall.
- Writes need admin.settings edit, a reason, and are audited; while off, every function answers
  `not_found`.
