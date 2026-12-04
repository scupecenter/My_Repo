# R2-3 follow-up: progress cards grouping and milestone weights in Settings (0952, 0.15.952), stacked on #950

Spec note for PR #957, written in the verification pass from the diff against its base branch (r2-2-baseline-variance). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: R2-3 follow-up: progress cards grouping and milestone weights in Settings (0952, 0.15.952), stacked on #950
- Base branch: `r2-2-baseline-variance`
- Migration: 0952_progress_groups_setting 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/app.module.ts`
- `apps/api/src/dashboard/dashboard-progress-groups.service.ts`
- `apps/api/src/dashboard/progress-groups-settings.controller.ts`
- `apps/api/src/dashboard/progress-groups-settings.schema.ts`
- `apps/api/src/dashboard/progress-groups-settings.service.ts`
Web:
- `apps/web/src/api/dashboard.ts`
- `apps/web/src/api/dashboardSettings.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/dashboardBaselineVariance.tsx`
- `apps/web/src/pages/dashboardProgressGroups.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/ProgressGroups.tsx`
## Tests
- `apps/api/test/progress-groups-settings.schema.test.ts`
## Docs
- `docs/changelog-fragments/2026-11-29-progress-settings.md`
