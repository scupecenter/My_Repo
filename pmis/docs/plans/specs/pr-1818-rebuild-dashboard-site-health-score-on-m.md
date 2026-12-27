# Rebuild: dashboard site health score on main (SUP-73 base)

Spec note for PR #1818, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Rebuild: dashboard site health score on main (SUP-73 base)
- Base branch: `main`
- Size: 25 files changed, 1544 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 884_site_health_score.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /dashboard/site-health (`apps/api/src/dashboard/site-health.controller.ts`)
- GET /dashboard/site-health/:site_id (`apps/api/src/dashboard/site-health.controller.ts`)
- GET /settings/dashboard/site-health-weights (`apps/api/src/dashboard/site-health.controller.ts`)
- PUT /settings/dashboard/site-health-weights (`apps/api/src/dashboard/site-health.controller.ts`)

## Contract paths added
- /settings/dashboard/site-health-weights
- /dashboard/site-health
- /dashboard/site-health/{site_id}

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- settings.audited

## Strings added (key names)
- en (18): title, hint, filter_hint, unscored, unscored_hint, search, empty, col_site, col_score, shown, excluded, weight_count, tasks, docs, snags, delay, note, invalid
- ar (18): title, hint, filter_hint, unscored, unscored_hint, search, empty, col_site, col_score, shown, excluded, weight_count, tasks, docs, snags, delay, note, invalid

## Tests added
- site health score (contract 0.15.0884) (`apps/api/test/site-health.test.ts`)
- lists scores with the bands and weights, validates the filters, and 404s an unknown site (`apps/api/test/site-health.test.ts`)
- the weights: default, admin-only write, rules, version, audit, and the card is in the dashboard catalogue (`apps/api/test/site-health.test.ts`)
- Dashboard: site health card (0.15.0884) (`apps/web/src/pages/dashboardSiteHealth.test.tsx`)
- lists the sites worst first with colour counts, filters by colour and shows the factors of a site (`apps/web/src/pages/dashboardSiteHealth.test.tsx`)
- Settings > Dashboard: site health weights (0.15.0884) (`apps/web/src/pages/dashboardSiteHealth.test.tsx`)
- the rule: whole numbers 0 to 100 and one above 0 (`apps/web/src/pages/dashboardSiteHealth.test.tsx`)
- saves new weights with a reason and moves the version (`apps/web/src/pages/dashboardSiteHealth.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/0884_site_health_score/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/dashboard/site-health.controller.ts`
- `apps/api/src/dashboard/site-health.schema.ts`
- `apps/api/src/dashboard/site-health.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/siteHealth.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardSiteHealth.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/SiteHealthWeights.tsx`
- `contracts/openapi.yaml`
- `db/sql/884_site_health_score.sql`
Tests:
- `apps/api/test/site-health.test.ts`
- `apps/web/src/pages/dashboardSiteHealth.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-site-health-r.md`
- `docs/reference/relations-map.md`
- `docs/spec/site-health-score.md`
