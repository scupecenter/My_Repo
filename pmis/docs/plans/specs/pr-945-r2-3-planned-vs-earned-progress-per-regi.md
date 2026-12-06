# R2-3: planned vs earned progress per region and contractor (0950, 0.15.950)

Spec note for PR #945, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: R2-3: planned vs earned progress per region and contractor (0950, 0.15.950)
- Base branch: `main`
- Migration: 0950_dash_progress_groups 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/app.module.ts`
- `apps/api/src/dashboard/dashboard-progress-groups.controller.ts`
- `apps/api/src/dashboard/dashboard-progress-groups.rules.ts`
- `apps/api/src/dashboard/dashboard-progress-groups.service.ts`
Web:
- `apps/web/src/api/dashboard.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardProgressGroups.tsx`
## Tests
- `apps/api/test/dashboard-progress-groups.rules.test.ts`
## Docs
- `docs/changelog-fragments/2026-11-29-progress-by-group.md`
