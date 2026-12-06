# Dashboard filter and picker option caps as operational limits (migration 4015, contract 0.15.4015)

Ahmed's standing lane (hardcoded limits to Settings), relayed by main 2026-12-04: the dashboard filter and picker option caps join Settings > Security > Limits (`ops.limits`). Defaults are the old values.

- `dashboard.phase_sets_max` (100, 1..1000): distinct phases of the phase site sets (`GET /dashboard` phase sets).
- `dashboard.filter_phases_max` (200, 1..1000): phase values the dashboard filter bar offers.
- `dashboard.filter_clusters_max` (500, 1..2000): cluster codes the dashboard filter bar offers.
- `dashboard.delay_parties_max` (500, 1..2000): external parties the delay periods answer offers for the party picker.

Edit path is the existing `PUT /settings/ops-limits` (System Admin, reason, If-Match, step-up, audit `ops_limits_update`). No table, key or route. Not run locally: API tests (no PostgreSQL in the sandbox); CI runs them.
