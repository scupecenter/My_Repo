# ENG-19: one RAG engine and one thresholds store (Settings > RAG thresholds)

Spec note for PR #1944, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-19: one RAG engine and one thresholds store (Settings > RAG thresholds)
- Base branch: `main`
- Size: 50 files changed, 3069 insertions(+), 175 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 4918_rag_engine.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/settings/rag-thresholds.controller.ts`)
- PUT / (`apps/api/src/settings/rag-thresholds.controller.ts`)

## Contract paths added
- /settings/rag-thresholds

## Schema models added
- none

## Settings keys referenced
- admin.settings
- ragt.range
- ragt.order
- ragt.title
- ragt.note
- ragt.enabled
- ragt.green
- ragt.amber
- ragt.suggest
- ui.guard_settings
- settings.audited

## Strings added (key names)
- en (44): section_screens_rag, rag, rag_title, col_receive_rate, hint_receive_rate, col_shortage_pct, hint_shortage_pct, forecast, site_health, site_health_hint, scorecard_level_green, scorecard_level_none, compare_level_green, compare_level_none, insufficient, level_ok, level_insufficient, none, level_green, level_none, title, note, enabled, green, amber
- ar (44): section_screens_rag, rag, rag_title, col_receive_rate, hint_receive_rate, col_shortage_pct, hint_shortage_pct, forecast, site_health, site_health_hint, scorecard_level_green, scorecard_level_none, compare_level_green, compare_level_none, insufficient, level_ok, level_insufficient, none, level_green, level_none, title, note, enabled, green, amber

## Tests added
- a percentage is none below the least sample, then green, amber, red (`apps/api/test/contractor-performance.test.ts`)
- RAG thresholds (contract 0.15.4918) (`apps/api/test/rag-thresholds.test.ts`)
- reads the catalogue (all off, agreed defaults), writes admin-only with If-Match, validates, versions and audits (`apps/api/test/rag-thresholds.test.ts`)
- the progress adapter stores the progress_* contexts and errors in the client's keys (no double prefix) (`apps/api/test/rag-thresholds.test.ts`)
- the engine colours identically in SQL and keeps the historic vocabulary (`apps/api/test/rag-thresholds.test.ts`)
- rag (`apps/web/src/lib/rag.test.ts`)
- colours a higher-is-better value from the green edge down (`apps/web/src/lib/rag.test.ts`)
- colours a lower-is-better value from the green edge up (`apps/web/src/lib/rag.test.ts`)
- is none when the context is off, missing or the value is missing (`apps/web/src/lib/rag.test.ts`)
- worstOf (`apps/web/src/lib/rag.test.ts`)
- is the worst tone, none only when every tone is none (`apps/web/src/lib/rag.test.ts`)
- ragContext (`apps/web/src/lib/rag.test.ts`)
- finds a context by code (`apps/web/src/lib/rag.test.ts`)
- RAG_TONE (`apps/web/src/lib/rag.test.ts`)
- has a class per tone, empty for none (`apps/web/src/lib/rag.test.ts`)
- RAG thresholds (`apps/web/src/pages/settings/ragThresholds.test.tsx`)
- starts with every context off and the suggested numbers, then saves a row with a reason (`apps/web/src/pages/settings/ragThresholds.test.tsx`)
- refuses a wrong order for the direction and numbers outside the range in the form, with no save (`apps/web/src/pages/settings/ragThresholds.test.tsx`)
- the server refuses an unknown context, a wrong order and a stale version (`apps/web/src/pages/settings/ragThresholds.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/4918_rag_engine/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/rag.ts`
- `apps/api/src/common/site-health.ts`
- `apps/api/src/contractors/contractor-performance.service.ts`
- `apps/api/src/dashboard/dashboard-extras.rules.ts`
- `apps/api/src/dashboard/dashboard-extras.service.ts`
- `apps/api/src/dashboard/dashboard-ops.rules.ts`
- `apps/api/src/dashboard/dashboard.service.ts`
- `apps/api/src/dashboard/warehouse-stock-card.controller.ts`
- `apps/api/src/kanban/kanban.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/api/src/settings/rag-thresholds.controller.ts`
- `apps/api/src/settings/rag-thresholds.schema.ts`
- `apps/api/src/settings/rag-thresholds.service.ts`
- `apps/api/src/views/saved-views.service.ts`
- `apps/web/src/api/ragThresholds.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/FormatRulesEditor.tsx`
- `apps/web/src/components/RegisterRiskMatrix.tsx`
- `apps/web/src/components/SitesBoard.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/condFormat.ts`
- `apps/web/src/lib/progressRag.ts`
- `apps/web/src/lib/rag.ts`
- `apps/web/src/lib/riskBands.ts`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/ContractorPerformance.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/dashboardCompare.tsx`
- `apps/web/src/pages/dashboardScorecard.tsx`
- `apps/web/src/pages/dashboardStock.tsx`
- `apps/web/src/pages/settings/RagThresholds.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/4918_rag_engine.sql`
Tests:
- `apps/api/test/contractor-performance.test.ts`
- `apps/api/test/dashboard-ops.rules.test.ts`
- `apps/api/test/rag-thresholds.test.ts`
- `apps/web/src/lib/rag.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/ragThresholds.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-rag-engine.md`
- `docs/specs/eng-19-rag-thresholds-engine.md`
