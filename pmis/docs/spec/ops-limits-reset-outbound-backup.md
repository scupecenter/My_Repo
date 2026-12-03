# Reset link, outbound retry and backup alert windows as operational limits (migration 4010, contract 0.15.4010)

Owner decision 2026-12-04 (hardcoded-constants sweep). Six numbers join Settings > Security > Limits (`ops.limits`). Defaults are the old values. Stacked on #2630 (migration 4007).

- `reset.link_minutes` (30, 5..1440) and `reset.cooldown_minutes` (2, 1..60): `auth_pwreset_request` (161). The reset e-mail states the live number.
- `outbound.lease_minutes` (2), `outbound.retry_first_minutes` (1), `outbound.retry_later_minutes` (5): `outbound_claim` and `outbound_mark` (612).
- `backup.alert_hours` (24, 1..168): `backup_missing_check` (239).

Edit path is the existing `PUT /settings/ops-limits` (System Admin, reason, If-Match, step-up, audit `ops_limits_update`). No table, key or route. The migration patches each live function definition in place and refuses to run if the text is not found exactly once.
Not run locally: API tests (no PostgreSQL in the sandbox); CI runs them. API tsc not run locally.
