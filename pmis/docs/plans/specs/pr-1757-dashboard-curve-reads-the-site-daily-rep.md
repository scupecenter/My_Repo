# Dashboard: curve reads the Site Daily Reports (re-land of #1083 own commits)

Spec note for PR #1757, extracted from the diff against its base branch (`build/gr1-site-daily-reports-reland`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Dashboard: curve reads the Site Daily Reports (re-land of #1083 own commits)
- Base branch: `build/gr1-site-daily-reports-reland`
- Size: 12 files changed, 87 insertions(+), 10 deletions(-)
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
- en (4): src_snapshots, src_tasks, src_tasks_reports, src_fallback
- ar (4): src_snapshots, src_tasks, src_tasks_reports, src_fallback

## Tests added
- with the source at tasks plus daily reports it draws the computed weeks and says which source fed the latest week (0.15.1191) (`apps/web/src/pages/dashboardScurve.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/dashboard/progress-curve.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/dashboardScurve.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/f20-dashboard-settings.test.ts`
- `apps/web/src/pages/dashboardScurve.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-dashboard-curve-source.md`
- `docs/specs/dashboard-curve-source.md`
