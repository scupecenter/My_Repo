# feat(bi): daily call budget for the BI feed, off by default (m208 g)

Spec note for PR #1791, extracted from the diff against its base branch (`feat/m208-bi-since`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(bi): daily call budget for the BI feed, off by default (m208 g)
- Base branch: `feat/m208-bi-since`
- Size: 15 files changed, 350 insertions(+), 30 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1821_bi_feed_daily_budget.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- bifeed.daily_calls
- bifeed.daily_calls_note

## Strings added (key names)
- en (2): daily_calls, daily_calls_note
- ar (2): daily_calls, daily_calls_note

## Tests added
- answers the daily budget standing with the datasets list (`apps/api/test/bi-feed-sync.test.ts`)
- takes a daily call budget, and refuses an invalid one (`apps/web/src/pages/settings/biFeed.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1821_bi_feed_daily_budget/migration.sql`
- `apps/api/src/bi/bi-feed.service.ts`
- `apps/api/src/bi/bi-settings.service.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/BiFeed.tsx`
- `contracts/openapi.yaml`
- `db/sql/1821_bi_feed_daily_budget.sql`
Tests:
- `apps/api/test/bi-feed-sync.test.ts`
- `apps/web/src/pages/settings/biFeed.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-bi-feed-daily-budget.md`
- `docs/spec/bi-feed.md`
