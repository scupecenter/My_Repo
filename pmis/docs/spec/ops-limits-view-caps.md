# List and view caps as operational limits (migration 4010, contract 0.15.4010)

Owner decision 2026-12-04 (hardcoded-constants sweep): the list and view caps join Settings > Security > Limits (`ops.limits`). Defaults are the old values.

- `data_hub.max_items` (5, 1..20): items in one Data hub widget list (batches that need an action, recent template changes).
- `logs.filter_window` (20000, 1000..100000): newest rows the log + Filter tree reads for one page (`filter_window` in the page answer states the live number).
- `filters.catalog_cap` (500, 50..5000): values one filter field offers before `truncated`.
- `relations.max_rows` (200, 50..2000): rows of one related-entities list.

Edit path is the existing `PUT /settings/ops-limits` (System Admin, reason, If-Match, step-up, audit `ops_limits_update`). No table, key or route. Hard safety ceilings that were never policy stay in code. Not run locally: API tests (no PostgreSQL in the sandbox); CI runs them.
