## Data quality report: three more checks (DI-8)

### Changed
- The Data quality report gains three checks, each an independent toggle inside the existing `data_quality.report` card, default OFF (`GET /reports/data-quality`, contract 0.15.10210, migration 10210):
  - `register_required_empty`: current register records in an open state with a required field missing (V4 rule); rows carry the record, the register and the missing field codes only, and link to the record.
  - `intake_waiting`: names waiting in the review queue per kind, with the pending and conflict counts and the age of the oldest waiting name; rows link to the review queue filtered by that kind.
  - `pmo_data_freshness`: approved baselines older than 90 days, and sites whose latest approved baseline has no cost match or a match older than 30 days (EVM data age); no rows until the PMO tables land.
- No new setting, no table, no permission change.
