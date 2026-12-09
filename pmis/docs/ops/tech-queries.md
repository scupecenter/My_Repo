# Technical Queries & Submittals register (G-3, migration 1132)

One row per technical query, drawing submittal or method statement: reference, revision, due date, status and the reply. The contractor and the document revision it relates to are linked.

- Key and module: `tech_queries`. Two approval levels, several records per site. Template: `TPL-TECH-QUERIES`.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links (switched off for enforcement until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded.
- Data reset: one part (`tech_queries`) in `data_reset_parts()`.
- Rollout: Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. The due date feeds the expiry radar (7 and 3 days). Follow-ups named on this row: the SLA clock on the review time, and blocking the linked task while a query is open. No permission change: no grant seeded, Matrix row empty. No security settings touched.

- SLA policy (migration 8104): setting `tech_queries.policy` (enabled, review SLA days, warn days, linked-task blocking, expiry lead days, open statuses), edited in Settings > Alerts > Policy (`GET`/`PUT /settings/tech-queries-policy`, admin.settings, reason, If-Match, audit `tech_queries_policy_update`). Off by default. When enabled, the hourly notification policy tick runs `tech_queries_sla_scan()` and writes deduped in-app notices only; no external channel is created.
