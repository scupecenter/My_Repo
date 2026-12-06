# KPI drilldown (LNK-22, 0.15.4092)

A custom metric widget of the dashboard (0886) showed a number - a count, a share or average days over a register, narrowed
by the widget's own filter tree - but the number led nowhere. Now every value carries `href`: the register list filtered by
the widget's own filter tree, so the click lands on the exact records behind the number. Each `by_state` row carries its own
`href`, the same list narrowed to its state.

## How
- The register list already reads a filter tree from the URL (`adv`, F3) and compiles it server-side against the register's
  whitelist with the caller's rights; the widget's filter is the same tree shape, compiled by the same engine. The href is
  `/registers/{register_key}?adv=<tree>`, plus `state=<state>` for a state row. No new filter path, no stored query, no
  permission change: the list applies the caller's module and region rights as always.
- The API builds the href (search results already return hrefs); the web card wraps the number and each state row in a link.

## Not covered
- The built-in dashboard KPIs (site-centric) already drill down to Site Master with their filter (dashboard-drilldowns);
  this row covers the register-backed custom metrics.

## Load and safety
Read only; the href is a string built from the widget definition the caller may already read. Rollback: ignore the field.

Tests: `apps/api/test/custom-widgets.test.ts` (href and per-state href, with and without a filter),
`apps/web/src/pages/dashboardCustomWidgets.test.tsx` (the number is a link to the register list).
