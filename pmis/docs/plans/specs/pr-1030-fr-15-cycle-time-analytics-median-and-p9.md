# FR-15: cycle-time analytics, median and P90

Spec note for PR #1030, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-15: cycle-time analytics, median and P90
- Base branch: `main`
- Size: 20 files changed, 506 insertions(+), 69 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1161_stage_times_breakdown.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /reports/stage-times/breakdown (`apps/api/src/insights/stage-times.controller.ts`)

## Contract paths added
- /reports/stage-times/breakdown

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (11): bd_title, bd_tip, bd_note, bd_by, bd_by_region, bd_by_contractor, bd_by_type, bd_none_contractor, bd_none_type, col_median, col_p90
- ar (11): bd_title, bd_tip, bd_note, bd_by, bd_by_region, bd_by_contractor, bd_by_type, bd_none_contractor, bd_none_type, col_median, col_p90

## Tests added
- answers the breakdown by region, contractor and type with the closed shape, refuses a bad group and writes nothing (1161) (`apps/api/test/stage-times.test.ts`)
- shows median and P90 by region, and regroups by contractor and type (`apps/web/src/components/StageTimes.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1161_stage_times_breakdown/migration.sql`
- `apps/api/src/insights/stage-times.controller.ts`
- `apps/api/src/insights/stage-times.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/api/x.ts`
- `apps/web/src/components/StageTimes.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.x.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Workload.tsx`
- `contracts/openapi.yaml`
- `db/sql/1161_stage_times_breakdown.sql`
Tests:
- `apps/api/test/stage-times.test.ts`
- `apps/web/src/components/StageTimes.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-cycle-time-analytics.md`
