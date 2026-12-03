# Report windows as operational limits (migration 4011, contract 0.15.4011)

Owner decision 2026-12-04 (hardcoded-constants sweep): the report windows join Settings > Security > Limits (`ops.limits`). Defaults are the old values.

- `curve.default_weeks` (12, 2..26): the progress-curve window when the caller does not pass `weeks`. The request ceiling of 26 stays in code: it guards the compute, it is not a policy.
- `weekly_pack.scurve_weeks` (26, 4..104): weekly snapshots in the S-curve sheet of the weekly pack.
- `weekly_pack.top_risks` (10, 1..50): highest open risks the weekly pack lists; the Risks sheet note states the live number.

Edit path is the existing `PUT /settings/ops-limits` (System Admin, reason, If-Match, step-up, audit `ops_limits_update`). No table, key or route. Not run locally: API tests (no PostgreSQL in the sandbox); CI runs them.
