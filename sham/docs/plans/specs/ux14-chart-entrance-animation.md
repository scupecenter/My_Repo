# Spec and plan: chart entrance animation (UX-14, with #1899 and #1905)

Status: spec and plan only. Owner request relayed by main on 2026-12-04. Overlap checked against #1905 (head 294e12299) the same day.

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
