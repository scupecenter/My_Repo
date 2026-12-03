# Dashboard risk top-10 sizes as operational limits (migration 4013, contract 0.15.4013)

Ahmed's standing lane (hardcoded limits to Settings), relayed by main 2026-12-04: the dashboard risk top-10 sizes join Settings > Security > Limits (`ops.limits`). Defaults are the old values.

- `dashboard.decisions_max` (10, 1..50): decision cards of the risk matrix answer (`GET /dashboard/extras`).
- `dashboard.open_risks_max` (10, 1..50): rows of the `top_open_risks` list in the same answer.

Edit path is the existing `PUT /settings/ops-limits` (System Admin, reason, If-Match, step-up, audit `ops_limits_update`). No table, key or route. Not run locally: API tests (no PostgreSQL in the sandbox); CI runs them.
