---
ar: درجة صحة لكل موقع في لوحة المتابعة
en: A health score per site on the dashboard
---
Restores closed PR #591. Migration 4157 (mirror `db/sql/4157_site_health_score.sql`). One score 0-100 and a colour per site from four factors (tasks on time, documents, open snags, delay periods), worst first: `GET /dashboard/site-health` and `GET /dashboard/site-health/{site_id}` (dashboard.view, region-scoped). Editable factor weights `dashboard.site_health_weights` via `GET`/`PUT /settings/dashboard/site-health-weights` (admin.settings, reason, If-Match, audited). Colours use the existing health bands. Dashboard card `site_health`, Settings weights card, EN/AR, mocks, API + web tests, spec `docs/spec/site-health-score.md`.
