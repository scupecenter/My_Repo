# Dashboard: burn-up, cumulative flow, velocity, forecast cone (stacked on #585)

Spec note for PR #613, written in the verification pass from the diff against its base branch (feat/dash-burndown). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Dashboard: burn-up, cumulative flow, velocity, forecast cone (stacked on #585)
- Base branch: `feat/dash-burndown`
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/dashboard/dashboard.controller.ts`
- `apps/api/src/dashboard/project-status.service.ts`
Web:
- `apps/web/src/api/dashboard.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/lib/agile.test.ts`
- `apps/web/src/lib/agile.ts`
- `apps/web/src/lib/scurve.ts`
- `apps/web/src/pages/dashboardAgile.tsx`
- `apps/web/src/pages/dashboardAgilePill.tsx`
- `apps/web/src/pages/dashboardScurve.test.tsx`
- `apps/web/src/pages/dashboardScurve.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Tests
- `apps/api/test/dashboard-agile-trend.test.ts`
- `apps/web/src/lib/agile.test.ts`
- `apps/web/src/pages/dashboardScurve.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-agile-trend.md`
- `docs/ops/dashboard-agile-trend.md`
