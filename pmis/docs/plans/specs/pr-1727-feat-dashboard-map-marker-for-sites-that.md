# feat(dashboard): map marker for sites that reached a milestone since the earlier day (DB-P10b step 2b), stacked on #1717

Spec note for PR #1727, extracted from the diff against its base branch (`feat/dash-compare-ops-asof`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(dashboard): map marker for sites that reached a milestone since the earlier day (DB-P10b step 2b), stacked on #1717
- Base branch: `feat/dash-compare-ops-asof`
- Size: 15 files changed, 181 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1801_dash_milestones_done.sql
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
- en (4): cmpOpsHint, reached_tip, since_legend, since_hint
- ar (4): cmpOpsHint, reached_tip, since_legend, since_hint

## Tests added
- marks the sites that reached a milestone since the earlier day, only when the option is on and a period is chosen (step 2b) (`apps/web/src/pages/dashboardComparePlacesOps.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1801_dash_milestones_done/migration.sql`
- `apps/api/src/dashboard/site-map.service.ts`
- `apps/web/src/api/dashboard.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/SiteMap.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Dashboard.tsx`
- `contracts/openapi.yaml`
- `db/sql/1801_dash_milestones_done.sql`
Tests:
- `apps/web/src/pages/dashboardComparePlacesOps.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-dash-compare-map-since.md`
- `docs/customer/dash-compare-map-since.md`
- `docs/spec/dashboard-compare-all-places.md`
