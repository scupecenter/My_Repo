# Dashboard: progress percent on the PMO, CW and TE tab buttons (DB-O)

Spec note for PR #1198, extracted from the diff against its base branch (`feat/dash-tabs-parts`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Dashboard: progress percent on the PMO, CW and TE tab buttons (DB-O)
- Base branch: `feat/dash-tabs-parts`
- Size: 14 files changed, 88 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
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
- en (1): progress
- ar (1): progress

## Tests added
- DashTabStrip progress (`apps/web/src/pages/dashboardTabStrip.test.tsx`)
- shows the percent of each part that has one, and nothing for the others (`apps/web/src/pages/dashboardTabStrip.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardTabStrip.tsx`
- `apps/web/src/styles/index.css`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/web/src/pages/dashboardTabStrip.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-dashboard-tab-percent.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
- `docs/customer/dashboard-views.md`
- `docs/spec/dashboard-tab-progress-percent.md`
