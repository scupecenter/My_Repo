# Dashboard: progress curve reads the Site Daily Reports (B, stacked on #978)

Spec note for PR #1083, extracted from the diff against its base branch (`build/gr-1-site-daily-reports`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Dashboard: progress curve reads the Site Daily Reports (B, stacked on #978)
- Base branch: `build/gr-1-site-daily-reports`
- Size: 27 files changed, 208 insertions(+), 50 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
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
- en (5): site_daily_reports, src_snapshots, src_tasks, src_tasks_reports, src_fallback
- ar (5): site_daily_reports, src_snapshots, src_tasks, src_tasks_reports, src_fallback

## Tests added
- applyReports (`apps/api/test/curve-reports.test.ts`)
- replaces the task figure of a site whose report is dated after its last approved task and moves the project by the mean difference (`apps/api/test/curve-reports.test.ts`)
- keeps the task figure when the report is not dated after the last approved task date (same day counts as not after) (`apps/api/test/curve-reports.test.ts`)
- ignores a site without a task figure, and a report for a site that is not in scope (`apps/api/test/curve-reports.test.ts`)
- clamps a report to 0 to 100 and the project figure to 0 to 100 (`apps/api/test/curve-reports.test.ts`)
- changes nothing when no site is in scope (`apps/api/test/curve-reports.test.ts`)
- with the source at tasks plus daily reports it draws the computed weeks and says which source fed the latest week (0.15.1191) (`apps/web/src/pages/dashboardScurve.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/dashboard/curve-reports.ts`
- `apps/api/src/dashboard/progress-curve.service.ts`
- `apps/api/src/exports/master-layout.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/registerForms.ts`
- `apps/web/src/lib/siteDataScreens.ts`
- `apps/web/src/mocks/handlers.admin.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/registersData.ts`
- `apps/web/src/pages/dashboardScurve.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/curve-reports.test.ts`
- `apps/api/test/f20-dashboard-settings.test.ts`
- `apps/api/test/matrix.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/registers.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
- `apps/web/src/pages/dashboardScurve.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-curve-daily-reports.md`
- `docs/reference/relations-map.md`
- `docs/specs/dashboard-curve-source.md`
