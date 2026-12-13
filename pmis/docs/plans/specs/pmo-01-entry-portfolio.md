# PMO-01: PMO entry + portfolio dashboard

## Purpose
One entry for the PMO: login → PMO page (role-based) → choose a project → site → record, with a clear
return path. One portfolio dashboard in three levels — executive, PMO, delivery — from ONE dataset, with
health (RAG, SPI) and the programme trend, a project picker, and drill-down portfolio → project → site → record.
The current dashboard stays (site delivery); this page is an addition, not a replacement.

## Flow and levels
- Entry: `GET /pmo`. The page opens only when the `pmo` dashboard tab is among the caller's roles
  (`me.effective.dashboard_tabs`; missing/empty = every tab, as in `pages/dashboardTabs.ts` 0163). Others see
  `NoPermission`. Nav entry `pmo` is gated by `BY_MODULE_VIEW` (`'pmo': 'dashboard'`).
- Executive (`?level=executive`, default): programme totals (projects, sites, progress, planned, SPI, RAG counts,
  best/worst project), the weekly trend from `GET /dashboard/status-snapshots` (last 8 points), and the portfolio
  cards from `GET /project-portfolios/rollup` (with the unassigned block).
- PMO (`?level=pmo`): project picker (`<select>`, `?project=<code>`), project cards, project detail (regions table,
  best/worst site links, delivery-view button). `?portfolio=<code>` filters to one portfolio's projects.
- Delivery (`?level=delivery&project=<code>`): the chosen project's regions and sites, links to the site pages
  (the records live there), and a link back to the site dashboard (`/dashboard?tab=pmo`).
- Return path: breadcrumb (PMO / portfolio / project) plus the level buttons; all state is in the URL query, so
  reload and share keep the place.

## Data (one dataset)
- `GET /portfolio/rollup` drives all three levels. `GET /project-portfolios/rollup` adds the portfolio cards on
  the executive level. `GET /dashboard/status-snapshots` drives the trend. Site codes resolve to site pages
  through the site map (`GET /dashboard/site-map`); an unresolvable code renders as plain text, never a dead link.
- `GET /settings/dashboard/portfolio` is the switch: off → the page says the dashboard is off and links to the
  dashboard settings. The rollup answering 404/501 → the page says the data is not available yet. Neither state
  crashes the page.

## Reuse (not rebuilt here)
| Part | Source |
| --- | --- |
| Portfolio rollup, aggregation, RAG engine | #1938, #1945, #2488 (Multi Project path), #3488, #3096 |
| Role-based dashboard display, `dashboard_tabs`, `allowedTabs` | #1325, `pages/dashboardTabs.ts` (0163) |
| PMO type setting (read-only here: the chip) | PMO-13 #3865, `GET /settings/pmo-type` (default controlling) |
| RAG chips, `PageHeader`, `States`, `LoadingSkeleton` | `lib/progressRag`, existing components |
| Widget/KPI registry (one source; switch OFF by default) | #1942 survivor, `GET /widget-registry` — this page only names metrics-dictionary keys (`PMO_TOTAL_METRIC_KEYS`, `data-metric-key` on the totals tiles); it defines no widget or KPI |
| PMO dashboard templates, defaults per role, cross-filter | #3977 survivor — this page defines no template, default or filter; its three levels are a layout over the one rollup dataset |

Unified order: this PR merges last, after #2488 (the portfolio rollup it consumes). The portfolio switch (`dashboard.portfolio`, owned by #2488) is OFF by default; while off, the page shows the off state and no dashboard section (including the foundation sections) mounts.

## PMO type
A setting, owned by PMO-13 #3865. This PR only reads it and shows the effective type as a chip in the header.
No type is hard-coded and no feature or setting is gated by type — every type has every feature and every setting.
Until #3865 lands the read answers 404 and the chip stays hidden; the rest of the page is unaffected.

## States and tests
- `Pmo.test.tsx`: off state; executive totals (2 projects, 16 sites, 51.7%, SPI 0.878) and trend (last point
  2026-11-19, 76.5%); picker + drill-down with site links resolving to the mock site ids (TR101, BG105);
  portfolio card filtering to its projects; delivery level with the dashboard link; type chip (Controlling by
  default, Directive after a switch).
- `pmo.test.ts`: unit tests of `pmoTabAllowed`, `pmoTotals`, `pmoTrend`.
- Mock: `handlers.settings.ts` carries the portfolio setting + both rollups + the PMO type read/switch (governance
  table of #3865, field for field). `realApi.ts` passes the six routes through to the real API.

## Out of scope
No migration, no API change, no contract change in this PR (the type setting is #3865's; the rollup is the
portfolio PRs'). No change to the current dashboard, no deletion, no merge of anything else.
