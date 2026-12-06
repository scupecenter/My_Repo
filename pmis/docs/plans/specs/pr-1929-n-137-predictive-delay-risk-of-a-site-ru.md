# N-137: predictive delay risk of a site (rules, column, card, alert)

Spec note for PR #1929, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-137: predictive delay risk of a site (rules, column, card, alert)
- Base branch: `main`
- Size: 66 files changed, 4270 insertions(+), 146 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2790_delay_risk.sql, 2791_delay_risk_alert.sql, 4917_rag_engine.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/dashboard/delay-risk (`apps/api/src/dashboard/delay-risk.controller.ts`)
- PUT /settings/dashboard/delay-risk (`apps/api/src/dashboard/delay-risk.controller.ts`)
- GET /dashboard/delay-risk (`apps/api/src/dashboard/delay-risk.controller.ts`)
- GET / (`apps/api/src/settings/rag-thresholds.controller.ts`)
- PUT / (`apps/api/src/settings/rag-thresholds.controller.ts`)

## Contract paths added
- /settings/rag-thresholds
- /settings/dashboard/delay-risk
- /dashboard/delay-risk

## Schema models added
- none

## Settings keys referenced
- admin.settings
- ui.guard_settings
- settings.audited
- ragt.range
- ragt.order
- ragt.title
- ragt.note
- ragt.enabled
- ragt.green
- ragt.amber
- ragt.suggest

## Strings added (key names)
- en (52): section_screens_rag, scorecard_level_green, scorecard_level_none, compare_level_green, compare_level_none, insufficient, level_ok, level_insufficient, none, level_green, level_none, title, note, enabled, rule_on, f_weight, f_days, f_full_at, bands_note, bands_link, err_weight, err_days, err_full, col, card_title
- ar (52): section_screens_rag, scorecard_level_green, scorecard_level_none, compare_level_green, compare_level_none, insufficient, level_ok, level_insufficient, none, level_green, level_none, title, note, enabled, rule_on, f_weight, f_days, f_full_at, bands_note, bands_link, err_weight, err_days, err_full, col, card_title

## Tests added
- a percentage is none below the least sample, then green, amber, red (`apps/api/test/contractor-performance.test.ts`)
- delay risk (`apps/api/test/delay-risk-api.test.ts`)
- is off by default with the default weights, and the list is empty (`apps/api/test/delay-risk-api.test.ts`)
- saves with a reason and If-Match, audits it, and refuses non-admins, stale versions and bad values (`apps/api/test/delay-risk-api.test.ts`)
- scores every visible site between 0 and 100 with four parts once it is on (`apps/api/test/delay-risk-api.test.ts`)
- RAG thresholds (contract 0.15.2860) (`apps/api/test/rag-thresholds.test.ts`)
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
- delay risk settings (`apps/web/src/pages/settings/delayRisk.test.tsx`)
- starts off with the default weights and saves the switch with a reason (`apps/web/src/pages/settings/delayRisk.test.tsx`)
- refuses a weight above 100, with no save (`apps/web/src/pages/settings/delayRisk.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2790_delay_risk/migration.sql`
- `apps/api/prisma/migrations/2791_delay_risk_alert/migration.sql`
- `apps/api/prisma/migrations/4917_rag_engine/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/rag.ts`
- `apps/api/src/contractors/contractor-performance.service.ts`
- `apps/api/src/dashboard/dashboard-extras.rules.ts`
- `apps/api/src/dashboard/dashboard-extras.service.ts`
- `apps/api/src/dashboard/dashboard-ops.rules.ts`
- `apps/api/src/dashboard/delay-risk.controller.ts`
- `apps/api/src/dashboard/delay-risk.schema.ts`
- `apps/api/src/dashboard/delay-risk.service.ts`
- `apps/api/src/kanban/kanban.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/api/src/settings/alert-rules.service.ts`
- `apps/api/src/settings/rag-thresholds.controller.ts`
- `apps/api/src/settings/rag-thresholds.schema.ts`
- `apps/api/src/settings/rag-thresholds.service.ts`
- `apps/web/src/api/delayRisk.ts`
- `apps/web/src/api/ragThresholds.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/DelayRiskChip.tsx`
- `apps/web/src/components/RegisterRiskMatrix.tsx`
- `apps/web/src/components/SitesBoard.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/progressRag.ts`
- `apps/web/src/lib/rag.ts`
- `apps/web/src/lib/riskBands.ts`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/ContractorPerformance.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/dashboardCompare.tsx`
- `apps/web/src/pages/dashboardDelayRisk.tsx`
- `apps/web/src/pages/dashboardScorecard.tsx`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/AutomationCentre.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/DelayRisk.tsx`
- `apps/web/src/pages/settings/RagThresholds.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/2790_delay_risk.sql`
- `db/sql/2791_delay_risk_alert.sql`
- `db/sql/4917_rag_engine.sql`
Tests:
- `apps/api/test/alert-rules-api.test.ts`
- `apps/api/test/contractor-performance.test.ts`
- `apps/api/test/dashboard-ops.rules.test.ts`
- `apps/api/test/delay-risk-api.test.ts`
- `apps/api/test/rag-thresholds.test.ts`
- `apps/web/src/lib/rag.test.ts`
- `apps/web/src/pages/dashboardScorecard.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/delayRisk.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-n137-delay-risk.md`
- `docs/customer/delay-risk.md`
- `docs/specs/eng-19-rag-thresholds-engine.md`
- `docs/specs/n137-delay-risk.md`
