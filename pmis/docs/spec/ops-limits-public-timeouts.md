# Public page cap, PDF engine and outbound timeout as operational limits (migration 4008, contract 0.15.4008)

Owner decision 2026-12-04 (hardcoded-constants sweep): four numbers in the API join Settings > Security > Limits (`ops.limits`). Defaults are the old values.

- `public.per_ip_per_minute` (120, 10..6000): requests per address per minute to the public sign-in page settings and the public look (`login-page.service.ts`, `ui-identity.service.ts`).
- `pdf.timeout_seconds` (30, 5..300) and `pdf.max_parallel` (2, 1..8): one render's time limit and renders at once (`pdf.service.ts`).
- `outbound.timeout_seconds` (10, 2..60): wait for an outside system on webhook and automation calls (`outbound.service.ts`).

Edit path is the existing `PUT /settings/ops-limits` (System Admin, reason, If-Match, step-up, audit `ops_limits_update`). No table, key or route.
Not run locally: API tests (no PostgreSQL in the sandbox); CI runs them. API tsc not run locally.
