# Filter catalogue, filter validation and master-comparison caps as operational limits (migration 4020, contract 0.15.4020)

Ahmed's standing lane (hardcoded limits to Settings), relayed by main 2026-12-04: the last caps of the sweep join Settings > Security > Limits (`ops.limits`). Defaults are the old values.

- `views.filter_registers_max` (60, 1..500): registers the filter catalogue offers.
- `views.filter_issues_max` (10, 1..100): validation issues a filter check returns.
- `master_import.diff_rows_max` (200000, 1000..1000000): diff rows the master comparison export includes.

Edit path is the existing `PUT /settings/ops-limits` (System Admin, reason, If-Match, step-up, audit `ops_limits_update`). No table, key or route. Not run locally: API tests (no PostgreSQL in the sandbox); CI runs them.
