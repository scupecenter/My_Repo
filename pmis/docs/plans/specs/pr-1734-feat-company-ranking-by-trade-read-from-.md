# feat: company ranking by trade, read from team specializations (K6, m159b)

Spec note for PR #1734, extracted from the diff against its base branch (`feat/k6-company-pdf`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: company ranking by trade, read from team specializations (K6, m159b)
- Base branch: `feat/k6-company-pdf`
- Size: 14 files changed, 99 insertions(+), 16 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1051_dash_index_texts.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (4): by_trade, trade_all, trade_all_hint, trade_hint
- ar (4): by_trade, trade_all, trade_all_hint, trade_hint

## Tests added
- counts a company under each trade of its teams and leaves a company with none out of the trade tabs (`apps/web/src/pages/companyScoreViews.test.tsx`)
- filters the ranking by trade (`apps/web/src/pages/companyScoreViews.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1051_dash_index_texts/migration.sql`
- `apps/api/src/contractors/contractor-performance.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/CompanyScoreReport.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/companyScoreGroups.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/CompanyScoreRanking.tsx`
- `contracts/openapi.yaml`
- `db/sql/1051_dash_index_texts.sql`
Tests:
- `apps/web/src/pages/companyScoreViews.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-company-score-trade-tabs.md`
- `docs/customer/company-ranking-by-trade.md`
