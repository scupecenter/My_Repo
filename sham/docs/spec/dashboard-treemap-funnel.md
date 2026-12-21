# Treemap and funnel cards (spec, dashboard item 8 of the 20-item list)

Status: built in this PR (migration 0802, mirror `db/sql/801_dash_treemap_funnel.sql`, contract 0.15.802).

## Requirement
Treemap and funnel charts: sites by region and status, and the pipeline funnel.

## What is reused
- The ECharts wrapper `components/EChart.tsx` and the lazy chart bundle `lib/echarts.ts` (two chart types added: treemap, funnel).
- The numbers of `GET /dashboard` (`regions.items[].by_overall_status`, `headline.milestones[]`): no new endpoint, so no new permission and the region visibility of the caller applies as before.
- The card catalogue of Settings, Screens, Dashboard (`dashboard_settings_catalogue()`, patched by text in migration 0802): the two cards get the visibility and order controls of every other card.

## Behaviour
- Treemap: one block per region (size = sites), inner blocks per status (completed, in progress, on hold, not started). Cancelled sites are not drawn.
- Funnel: the sites that reached each milestone, in workflow order.
- Both show the same numbers as text under the chart, have an EN/AR title, an (i) hover hint and an empty state, and follow the theme and RTL.

## Tests
Web: `pages/dashboardCharts.test.tsx`. API: the catalogue assertion in `test/dashboard-treemap-funnel.test.ts`.

## Label size (N-035)

A tile whose share of all sites is under 4 percent shows no label; the tooltip still names it. Text wider than its tile is cut with an ellipsis. No setting, no API change. Source: `dashboardCharts.tsx` `treemapLabelText`, test `dashboardCharts.test.tsx`.
