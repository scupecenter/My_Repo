# Ops dashboard materials top-10 sizes as operational limits (migration 4014, contract 0.15.4014)

Ahmed's standing lane (hardcoded limits to Settings), relayed by main 2026-12-04: the ops dashboard materials top-10 sizes join Settings > Security > Limits (`ops.limits`). Defaults are the old values.

- `dashboard.top_shortages_max` (10, 1..50): rows of the `top_shortages` list in the materials section (`GET /dashboard/ops`).
- `dashboard.by_contractor_max` (10, 1..50): rows of the `by_contractor` summary in the same section.

Edit path is the existing `PUT /settings/ops-limits` (System Admin, reason, If-Match, step-up, audit `ops_limits_update`). No table, key or route. Not run locally: API tests (no PostgreSQL in the sandbox); CI runs them.
