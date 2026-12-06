# Remaining list caps as operational limits (migration 4016, contract 0.15.4016)

Ahmed's standing lane (hardcoded limits to Settings), relayed by main 2026-12-04: the remaining hardcoded list caps join Settings > Security > Limits (`ops.limits`). Defaults are the old values.

- `scenario.gate_events_max` (500, 1..2000): gate events of a site.
- `logs.sessions_max` (500, 1..2000): sessions of the online-now list (Users and Roles).
- `master_import.staff_rows_max` (2000, 1..10000): staff sheet rows a master import workbook stages.
- `templates.list_values_max` (5000, 1..20000): values of the dropdown list values export.
- `import.error_rows_max` (5000, 1..20000): error rows of the import batch error report.

Edit path is the existing `PUT /settings/ops-limits` (System Admin, reason, If-Match, step-up, audit `ops_limits_update`). No table, key or route. Not run locally: API tests (no PostgreSQL in the sandbox); CI runs them.
