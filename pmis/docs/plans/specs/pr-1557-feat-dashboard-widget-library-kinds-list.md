# feat(dashboard): widget library kinds list, SLA and map, shared ChartView (R2-5)

Spec note for PR #1557, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(dashboard): widget library kinds list, SLA and map, shared ChartView (R2-5)
- Base branch: `main`
- Size: 18 files changed, 518 insertions(+), 47 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1475_widget_list_kind.sql, 1476_widget_sla_map_kinds.sql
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
- en (22): custom, no_rows, avg_days, overdue_share, map_off, map_label, kind_label, kind_hint, count, share, by_state_bar, by_state_donut, latest_list, sla_overdue, sites_map, view_label, view_hint, view_pick, sla_days, sla_days_hint, chart_list, chart_map
- ar (22): custom, no_rows, avg_days, overdue_share, map_off, map_label, kind_label, kind_hint, count, share, by_state_bar, by_state_donut, latest_list, sla_overdue, sites_map, view_label, view_hint, view_pick, chart_list, chart_map, sla_days, sla_days_hint

## Tests added
- custom widget schema (`apps/api/test/custom-widgets-overdue-schema.test.ts`)
- accepts the overdue share measure with its own SLA days (`apps/api/test/custom-widgets-overdue-schema.test.ts`)
- keeps the SLA days between 1 and 365 whole days (`apps/api/test/custom-widgets-overdue-schema.test.ts`)
- accepts the list and map charts, and still refuses an unknown chart or measure (`apps/api/test/custom-widgets-overdue-schema.test.ts`)
- the chart defaults to none and unknown keys are refused (`apps/api/test/custom-widgets-overdue-schema.test.ts`)
- the PUT body needs a reason and at most 30 items (`apps/api/test/custom-widgets-overdue-schema.test.ts`)
- R2-5: the widget library (`apps/web/src/pages/dashboardCustomWidgets.test.tsx`)
- picking a library kind sets the measure and the chart in Settings > Dashboard (`apps/web/src/pages/dashboardCustomWidgets.test.tsx`)
- the list kind shows the latest matching records on the dashboard (`apps/web/src/pages/dashboardCustomWidgets.test.tsx`)
- the SLA kind has its own days setting and shows its value on the dashboard (`apps/web/src/pages/dashboardCustomWidgets.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1475_widget_list_kind/migration.sql`
- `apps/api/prisma/migrations/1476_widget_sla_map_kinds/migration.sql`
- `apps/api/src/dashboard/custom-widgets.schema.ts`
- `apps/api/src/dashboard/custom-widgets.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/pages/dashboardCustomWidget.tsx`
- `apps/web/src/pages/settings/CustomWidgets.tsx`
- `apps/web/src/pages/settings/widgetLibrary.ts`
- `contracts/openapi.yaml`
- `db/sql/1475_widget_list_kind.sql`
- `db/sql/1476_widget_sla_map_kinds.sql`
Tests:
- `apps/api/test/custom-widgets-overdue-schema.test.ts`
- `apps/web/src/pages/dashboardCustomWidgets.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-widget-library-r2-5.md`
- `docs/spec/dashboard-custom-widgets.md`
