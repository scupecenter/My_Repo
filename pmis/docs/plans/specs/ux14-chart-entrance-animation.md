# Spec and plan: chart entrance animation (UX-14, with #1899 and #1905)

Status (checked against main 2026-12-09): 0 of 8 points executed, 8 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Prereq (#1905): first draw animates once, data refresh merges: EChart.tsx has only a reduced-motion switch; carrier not on main
- Prereq (#1905): chart skeleton LoadingSkeleton variant chart: LoadingSkeleton on main has no variant prop (components/States.tsx)
- Prereq (#1905): Settings switch loading polish and motion: not found
- Plan 1 EChart optional kind prop (bar, line, pie): not built
- Plan 2 Skeleton takes kind: bars, polyline, ring; same height, aria-busy: not built
- Plan 3 Tests per kind, reduced motion, no layout shift: not built
- Plan 4 No new setting, no change to animation: n/a until built
- Plan 5 Docs line, Arabic fragment, HANDOVER row: not built


## What the owner asked
Bars and lines fill once when a chart first appears. While the chart loads, a skeleton in the shape of the chart shows. It uses the same Settings switch as the rest of the loading and motion system.

## Already built in #1905 (not repeated here)
- `EChart.tsx`: the first draw animates up to the values once; a data refresh merges, so values slide with no replay; only a theme, direction, language or chart-shape change rebuilds.
- A chart skeleton (`LoadingSkeleton variant="chart"`) holds the space until the chart engine is ready.
- The switch: Settings > Screens > Interface, loading polish (master, `charts`, level full or subtle), and the reduced-motion choice (Settings > Screens > Motion, or the system setting).

## The gap this item adds
The chart skeleton is always seven bars. The owner asked for the shape of the chart. Plan, on top of #1905:
1. `EChart` gets an optional `kind: 'bar' | 'line' | 'pie'` prop, filled by `ChartView` and by the dashboard charts that already know their kind. The default stays `bar`.
2. `LoadingSkeleton variant="chart"` takes `kind`: bars (as now), a polyline with six points over a faint axis, a ring. Same block class, same shimmer rule (`shimmer` off in reduced motion), same height as the chart so nothing jumps, `aria-busy` and the chart's label kept.
3. Tests: each kind renders its shape; reduced motion gives a static skeleton; the chart replaces the skeleton without a layout shift.
4. No new setting. No change to the entrance animation.
5. Docs: one line in `docs/customer/loading-polish.md`; Arabic changelog fragment; HANDOVER row.
6. Order: after #1899 and #1905 merge, or on top of #1905.
