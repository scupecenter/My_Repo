# Site ID list caps as operational limits (migration 4006, contract 0.15.4006)

Owner decision 2026-12-04 (hardcoded-constants sweep): the caps on Site ID lists join Settings > Security > Limits (`ops.limits`). Defaults are the old values.

- `search.max_site_ids` (1000, 100..10000): Site IDs pasted into one search (`parseSiteSearch`, `too_many_codes`).
- `lists.max_site_ids` (500, 50..5000): Site IDs in one list filter: documents grid `site_code` (`too_many`), `site_codes` on site lists (`invalid`), template `site_ids` (`too_many`).

Edit path is the existing `PUT /settings/ops-limits` (System Admin, reason, If-Match, step-up, audit `ops_limits_update`). No table, key or route. The refusal messages now state the live number; the web text for the pasted search no longer states 1000.
Not run locally: API tests (no PostgreSQL in the sandbox); CI runs them.
