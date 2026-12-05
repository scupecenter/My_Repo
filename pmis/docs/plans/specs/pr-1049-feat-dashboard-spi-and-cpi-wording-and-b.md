# feat(dashboard): SPI and CPI wording and band edges in Settings

Spec note for PR #1049, extracted from the diff against its base branch (`feat/dash-spi-cpi`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(dashboard): SPI and CPI wording and band edges in Settings
- Base branch: `feat/dash-spi-cpi`
- Size: 22 files changed, 750 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3818_dash_index_texts.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /dashboard/index-texts (`apps/api/src/dashboard/dashboard-settings.controller.ts`)
- PUT /dashboard/index-texts (`apps/api/src/dashboard/dashboard-settings.controller.ts`)

## Contract paths added
- /settings/dashboard/index-texts

## Schema models added
- none

## Settings keys referenced
- spi.ahead
- spi.on
- spi.behind
- spi.explain
- cpi.ahead
- cpi.on
- cpi.behind
- cpi.explain
- admin.settings
- ui.guard_settings
- settings.audited

## Strings added (key names)
- en (15): title, note, lower, upper, lang_en, lang_ar, invalid, spi.ahead, spi.on, spi.behind, spi.explain, cpi.ahead, cpi.on, cpi.behind, cpi.explain
- ar (15): title, note, lower, upper, lang_en, lang_ar, invalid, spi.ahead, spi.on, spi.behind, spi.explain, cpi.ahead, cpi.on, cpi.behind, cpi.explain

## Tests added
- SPI and CPI wording (contract 0.15.3818): default edges, admin-only write, order and key rules, version, audit, empty text drops back to built-in (`apps/api/test/f20-dashboard-settings.test.ts`)
- SPI and CPI wording (`apps/web/src/pages/settings/indexTexts.test.tsx`)
- the rule: both edges above 0 up to 10, lower below upper (`apps/web/src/pages/settings/indexTexts.test.tsx`)
- shows the stored edges, saves a typed wording with a reason and moves the version (`apps/web/src/pages/settings/indexTexts.test.tsx`)
- the server refuses a bad order, a missing reason and a stale version (`apps/web/src/pages/settings/indexTexts.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3818_dash_index_texts/migration.sql`
- `apps/api/src/dashboard/dashboard-settings.controller.ts`
- `apps/api/src/dashboard/dashboard-settings.schema.ts`
- `apps/api/src/dashboard/dashboard-settings.service.ts`
- `apps/web/src/api/dashboardSettings.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/dashboardIndexReading.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/IndexTexts.tsx`
- `contracts/openapi.yaml`
- `db/sql/3818_dash_index_texts.sql`
Tests:
- `apps/api/test/f20-dashboard-settings.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/indexTexts.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-dashboard-index-texts.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-index-texts.md`
