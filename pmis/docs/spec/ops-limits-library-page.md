# Largest archive page as an operational limit (migration 4009, contract 0.15.4009)

Owner decision 2026-12-04 (hardcoded-constants sweep): `library.page_max` (200, 50..1000), the most rows one request to `GET /library/archive/rows` may return, joins Settings > Security > Limits (`ops.limits`). The default is the old value.

Edit path is the existing `PUT /settings/ops-limits` (System Admin, reason, If-Match, step-up, audit `ops_limits_update`). No table, key or route.
Not run locally: API tests (no PostgreSQL in the sandbox); CI runs them. API tsc not run locally.
