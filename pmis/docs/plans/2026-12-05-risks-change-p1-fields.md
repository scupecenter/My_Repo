# Risks and change control P1 fields — records review 2026-12-05

Source: the registers best-practice review of 2026-12-05 (section 1.3, risks and change_control). Migration 4138, mirror `db/sql/4138_risks_change_p1_fields.sql`. Additive: no table, no contract path, no permission, role or grant change; nothing already recorded changes.

- **Risks**: `residual_probability`, `residual_impact`, `residual_score` (Assessment), `contingency_cost`, `contingency_time_days` (Response), `materialized_record` (Tracking — the issue/change/quality record the risk materialized into; text, the target varies).
- **Change control**: `cost_impact`, `schedule_impact_days`, `scope_impact`, `risk_impact` (Values), `implementation_date`, `implementer` (user), `verification_date`, `closure_date` (Effective dates), `rollback_plan` (Reason), `requester` (user, Request), `change_file` (file, Change).

Already fixed: `risks.category/scope/response/status/trend` and `change_control.change_type/change_scope` are Settings lists since 056; `risks.affected_site_list` (multi_site), the contractor link and `risk_owner_user` exist. The review's notes on those predate the links.
