# FR-15: cycle-time analytics, median and P90

Spec note for PR #1030, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: FR-15: cycle-time analytics, median and P90
- Base branch: `main`
- Migration: 1161_stage_times_breakdown 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/insights/stage-times.controller.ts`
- `apps/api/src/insights/stage-times.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/api/x.ts`
- `apps/web/src/components/StageTimes.test.tsx`
- `apps/web/src/components/StageTimes.tsx`
- `apps/web/src/pages/Workload.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Tests
- `apps/api/test/stage-times.test.ts`
- `apps/web/src/components/StageTimes.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-cycle-time-analytics.md`
