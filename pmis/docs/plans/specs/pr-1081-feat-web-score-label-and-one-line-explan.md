# feat(web): score label and one-line explanation on health score, company score and ranking

Spec note for PR #1081, extracted from the diff against its base branch (`feat/dash-index-wording`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): score label and one-line explanation on health score, company score and ranking
- Base branch: `feat/dash-index-wording`
- Size: 15 files changed, 244 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, db
- Migration: 3821_dash_score_texts.sql
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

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
- score.green.label
- score.green.explain
- score.amber.label
- score.amber.explain
- score.red.label
- score.red.explain

## Strings added (key names)
- en (7): cpi.explain, score.green.label, score.green.explain, score.amber.label, score.amber.explain, score.red.label, score.red.explain
- ar (7): cpi.explain, score.green.label, score.green.explain, score.amber.label, score.amber.explain, score.red.label, score.red.explain

## Tests added
- scoreBand (`apps/web/src/components/ScoreReading.test.tsx`)
- bands a score from the Settings lines (`apps/web/src/components/ScoreReading.test.tsx`)
- gives no band without a score or bands (`apps/web/src/components/ScoreReading.test.tsx`)
- scoreText (R2-15 Settings override) (`apps/web/src/components/ScoreReading.test.tsx`)
- uses the saved wording, and the built-in text when it is empty or missing (`apps/web/src/components/ScoreReading.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3821_dash_score_texts/migration.sql`
- `apps/api/src/dashboard/dashboard-settings.schema.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/CompanyScoreCard.tsx`
- `apps/web/src/components/ScoreReading.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/CompanyScoreRanking.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/settings/IndexTexts.tsx`
- `db/sql/3821_dash_score_texts.sql`
Tests:
- `apps/web/src/components/ScoreReading.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-score-labels.md`
- `docs/spec/dashboard-index-texts.md`
