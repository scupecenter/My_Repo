# EVM control accounts and variance analysis

Migration 9923, settings `pmo.evm.control_accounts`, off by default.

- **Control accounts** (`pmo_evm_control_accounts`): the same code the WBS structures carry, with
  WBS/OBS/CBS codes, the control account manager, budget at completion, currency and the
  earned-value method (percent complete, 0/100, 50/50, milestone weighted, apportioned, level of
  effort).
- **Periods** (`pmo_evm_periods`): planned value, earned value and actual cost per period, with an
  optional bottom-up estimate to complete.
- **Variance analysis** (`pmo_evm_analysis`): cost and schedule variance (amount and percent), CPI,
  SPI, percent complete and spent, estimate at completion by the configured method (`cpi`, `cpi_spi`,
  `budget_rate`, `bottom_up`), estimate to complete, variance at completion, and TCPI to BAC and to
  EAC. Division by zero answers null, never a misleading zero.
- A cost or schedule variance beyond `variance_threshold_pct` is flagged as a breach and, while
  `require_variance_narrative` is on, cannot be saved without a variance narrative and a corrective
  action.
- Writes need admin.settings edit, a reason, and are audited; while off, every function answers
  `not_found`.
