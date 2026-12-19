# Dashboard site health list and card (migration 9999, contract 0.15.9999)

Status: built. Product: Sham EPM.

What it does
- `GET /dashboard/site-health` (list, worst first, filters `health`, `region_id`, `q`, paging): one colour per site. `dashboard.view`, limited to the caller's dashboard regions.
- Dashboard card `site_health` (shown, hidden and ordered in Settings > Dashboard and in personal layouts): colour counts that filter, search, and the site list with its colour. Hover hints, EN and AR.

Choices recorded
- The colour is the shared site health of the thresholds store: the worst colour of the enabled `site_tasks_late_pct`, `site_open_snags`, `site_docs_missing_pct` and `site_sla_breach_pct` contexts (Settings > RAG thresholds), measured by `apps/api/src/common/site-health.ts` — the same health the sites board chip and the dashboard region rollup show. A site has no colour (null, counted as not scored) while every context is off or nothing colours it; completed sites carry no colour.
- The current stage of a site comes from the shared `siteStageCtes` of `GET /sites`, as in the region rollup.
- Migration 9999 (mirror `db/sql/9999_site_health_card.sql`) is catalogue only: it adds the `site_health` card to `dashboard_settings_catalogue()`. No table, setting, function, grant or permission.

Tests
- API: `test/dashboard-site-health.test.ts` (shape, colour vocabulary, counts reconcile, worst first, filters, catalogue, no weights setting). Web: `pages/dashboardSiteHealth.test.tsx` (card, counts, colour filter).

## Score detail and weights (0.15.0884, migration 0884)

# feat(dashboard): site health score, one score and colour per site (migration 0884, contract 0.15.0884)

Status: BUILT in PR #591. Product: Sham PMIS.

Draft. Site health score: one score (0 to 100) and a colour per site. Migration 0884 (mirror db/sql/884), contract 0.15.0884. Numbers re-checked free against live main and all open PRs and branches at 13:30.

What it does
- GET /dashboard/site-health (list, worst first, filters band, region, search, paging) and GET /dashboard/site-health/{site_id} (the factors behind the score). dashboard.view, limited to the caller's dashboard regions.
- Dashboard card `site_health` (shown, hidden and ordered in Settings > Dashboard and in personal layouts): colour counts that filter, search, table with the four factors, click a site for weight and item count per factor. Hover hints on every factor, EN and AR.
- Settings > Dashboard > Site health weights: GET/PUT /settings/dashboard/site-health-weights (admin.settings, reason, If-Match, audit row site_health_weights_update).

Choices recorded
- Reuse: colours come from the existing dashboard.health_bands (no second band setting). Factors read the same tables as the project health index (task_instances with the SLA clock, document_slots, snags, task_delay_periods). No new table, additive migration.
- The project index (dash_sec_health) runs on temp tables built per dashboard call, so I did not call it per site. This is a self-contained per-site function with the same ideas. Factors: tasks on time (closed within SLA max plus open not past due), documents (mandatory slots of approved tasks approved), snags (100 minus 30 critical, 15 major, 5 other open), delay (100 minus 10 per delay-period day in the last 30). A factor with no data is left out and its weight shared, as in the project index.
- Default weights 40, 20, 25, 15 are my assumption; editable in Settings. Admin-override tasks are left out.
- Not scored (null) when no factor has data; counted separately.

Tests
- API: test/site-health.test.ts (shape, band rule, worst first, filters, 404, weights rules, version, audit, catalogue). Web: pages/dashboardSiteHealth.test.tsx (3 tests pass locally), i18n parity tests pass, tsc clean for src. No local Postgres: migration verified statically, CI is the gate.
