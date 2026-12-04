# Spec and plan: chart entrance animation (UX-14, with #1899 and #1905)

Status: spec and plan only. No code in this PR. Owner request relayed by main on 2026-12-04.

## What the owner asked
Bars and lines fill once when a chart first appears. While the data loads, a skeleton in the shape of the chart shows instead of a blank box. It uses the same Settings switch as the rest of the motion system.

## Existing parts on main
- `apps/web/src/components/ChartView.tsx` (bar and pie view of a view mode) and `EChart.tsx` (the shared ECharts wrapper). The dashboard charts use the same wrapper.
- The switch: Settings, Screens, Motion (`pages/settings/MotionSettings.tsx`, `lib/motion.ts`, API pref `motion: full | reduced` in `settings/ui-prefs.ts`). "Reduced" already says it turns off charts and the map pulse. `prefers-reduced-motion` is honoured by "Automatic".

## Decisions (safest and most complete, nothing dropped)
1. One switch only. No new setting. "Reduced" (or the system preference in "Automatic") means: no entrance animation, and the skeleton shows as a static shape without a shimmer.
2. Entrance plays once per mount of a chart, never on data refresh, filter change, resize or language switch (`animationDurationUpdate: 0`). Bars grow from the axis, lines draw left to right, the ring sweeps once. Duration 600 ms, ease-out.
3. The skeleton has the chart's shape: 5 bars of rising height for a bar chart, a line with 6 points for a line chart, a ring for a pie. It keeps the final chart's height so the page does not jump. It carries `aria-busy="true"` and the text alternative of the chart.
4. RTL: the chart stays LTR (existing rule). The skeleton does too.
5. The numbers as text below the chart (existing accessibility rule) are not animated and render at once.
6. Every chart goes through `EChart.tsx`, so one change covers `ChartView`, the dashboard and view modes. Charts drawn elsewhere without it are listed in step 1 of the plan.

## Plan
1. Inventory: list every chart call site and confirm it uses `EChart.tsx` (expected: all). Any that does not is moved onto it.
2. `EChart.tsx`: add `animation` options driven by `currentMotion()`; subscribe to the motion change event so toggling the switch applies without a reload.
3. New `ChartSkeleton.tsx` with `kind: bar | line | pie`, used by `EChart` while its `loading` prop is true. CSS in `styles/motion.css` with the existing reduced-motion block.
4. Tests (vitest): reduced mode gives `animation: false`; full mode gives the entrance and `animationDurationUpdate: 0`; skeleton renders per kind and keeps the height; no layout shift between skeleton and chart.
5. Visual check in light and dark themes, EN and AR, with a screenshot in the PR.
6. Docs: customer doc line under Settings, Motion; Arabic changelog fragment; HANDOVER row.
7. Order: after #1899 and #1905 (UX-14) merge, or rebased on them. This spec does not change their files.

## Out of scope
New settings, per-chart switches, sound, any change to data or numbers.
