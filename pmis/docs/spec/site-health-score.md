# Dashboard site health list and card (migration 9999, contract 0.15.9999)

Status: built. Product: Sham PMIS.

What it does
- `GET /dashboard/site-health` (list, worst first, filters `health`, `region_id`, `q`, paging): one colour per site. `dashboard.view`, limited to the caller's dashboard regions.
- Dashboard card `site_health` (shown, hidden and ordered in Settings > Dashboard and in personal layouts): colour counts that filter, search, and the site list with its colour. Hover hints, EN and AR.

Choices recorded
- The colour is the shared site health of the thresholds store: the worst colour of the enabled `site_tasks_late_pct`, `site_open_snags`, `site_docs_missing_pct` and `site_sla_breach_pct` contexts (Settings > RAG thresholds), measured by `apps/api/src/common/site-health.ts` — the same health the sites board chip and the dashboard region rollup show. A site has no colour (null, counted as not scored) while every context is off or nothing colours it; completed sites carry no colour.
- The current stage of a site comes from the shared `siteStageCtes` of `GET /sites`, as in the region rollup.
- Migration 9999 (mirror `db/sql/9999_site_health_card.sql`) is catalogue only: it adds the `site_health` card to `dashboard_settings_catalogue()`. No table, setting, function, grant or permission.

Tests
- API: `test/dashboard-site-health.test.ts` (shape, colour vocabulary, counts reconcile, worst first, filters, catalogue, no weights setting). Web: `pages/dashboardSiteHealth.test.tsx` (card, counts, colour filter).
