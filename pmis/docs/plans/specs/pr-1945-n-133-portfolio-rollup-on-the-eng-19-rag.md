# N-133: portfolio rollup on the ENG-19 RAG engine (stacked on #1944)

Spec note for PR #1945, extracted from the diff against its base branch (`feat/rag-thresholds-engine`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-133: portfolio rollup on the ENG-19 RAG engine (stacked on #1944)
- Base branch: `feat/rag-thresholds-engine`
- Size: 33 files changed, 2048 insertions(+), 422 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2640_portfolio_rollup.sql, 4925_rag_engine.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /portfolio/rollup (`apps/api/src/dashboard/portfolio.controller.ts`)
- GET /settings/dashboard/portfolio (`apps/api/src/dashboard/portfolio.controller.ts`)
- PUT /settings/dashboard/portfolio (`apps/api/src/dashboard/portfolio.controller.ts`)

## Contract paths added
- /portfolio/rollup
- /settings/dashboard/portfolio

## Schema models added
- model Project

## Settings keys referenced
- settings.audited
- ui.guard_settings

## Strings added (key names)
- en (27): forecast, site_health, site_health_hint, insufficient, level_ok, level_insufficient, title, subtitle, off, off_hint, off_open_settings, empty, empty_hint, sites, sites_short, progress, planned, spi, region, best, worst, rag_green, rag_amber, rag_red, unassigned
- ar (27): forecast, site_health, site_health_hint, insufficient, level_ok, level_insufficient, title, subtitle, off, off_hint, off_open_settings, empty, empty_hint, sites, sites_short, progress, planned, spi, region, best, worst, rag_green, rag_amber, rag_red, unassigned

## Tests added
- portfolio rollup (N-133) (`apps/api/test/portfolio.test.ts`)
- rolls every visible site of the project up for an all-regions caller (`apps/api/test/portfolio.test.ts`)
- shows a region-restricted caller only the sites and region rows of their own regions (`apps/api/test/portfolio.test.ts`)
- keeps the rollup off the API while the hub setting is off, and without the grant (`apps/api/test/portfolio.test.ts`)
- draws nothing while the answer is loading (`apps/web/src/pages/dashboardHubCards.test.tsx`)
- shows only the tiles the caller may see (`apps/web/src/pages/dashboardHubCards.test.tsx`)
- says so when no tile is available (`apps/web/src/pages/dashboardHubCards.test.tsx`)
- adds the portfolio tile only while the setting is on (N-133, 0.15.2003) (`apps/web/src/pages/dashboardHubCards.test.tsx`)
- portfolio rollup (N-133) (`apps/web/src/pages/portfolio.test.tsx`)
- says the rollup is off until an admin turns it on (`apps/web/src/pages/portfolio.test.tsx`)
- draws one card per project with its figures, regions and standout sites once on (`apps/web/src/pages/portfolio.test.tsx`)
- shows the Arabic project and region names in Arabic (`apps/web/src/pages/portfolio.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2640_portfolio_rollup/migration.sql`
- `apps/api/prisma/migrations/4925_rag_engine/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/app.module.ts`
- `apps/api/src/dashboard/portfolio.controller.ts`
- `apps/api/src/dashboard/portfolio.schema.ts`
- `apps/api/src/dashboard/portfolio.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/dashboardSettings.ts`
- `apps/web/src/api/portfolio.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Portfolio.tsx`
- `apps/web/src/pages/dashboardHubCards.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/PortfolioSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/2640_portfolio_rollup.sql`
- `db/sql/4925_rag_engine.sql`
Tests:
- `apps/api/test/global-setup.ts`
- `apps/api/test/helpers.ts`
- `apps/api/test/portfolio.test.ts`
- `apps/api/test/rag-thresholds.test.ts`
- `apps/web/src/pages/dashboardHubCards.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/portfolio.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-portfolio-rollup.md`
- `docs/specs/eng-19-rag-thresholds-engine.md`
