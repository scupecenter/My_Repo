# Dashboard card grid (DB-A: DB-1..DB-4)

The cards of a dashboard tab flow in one two-column grid (large screens) with equal heights per row. The eleven follow-up cards (procurement, permits and HSE, GECOL/HLC, contractors, quality, approvals, finance, changes, invoices, warehouse, stale items) are half width; every other card is full width. A half card without a partner takes the full width. A hidden card (Settings > Dashboard, per tab and per user, F20) leaves no gap, because the plan is made from the shown cards only (`spanPlan` in `pages/dashboardLayout.ts`).

- Setting: personal switch "Dashboard card grid" (Settings > Screens > Interface > On this device), default on; off gives one card per row as before.
- No change to which cards exist, their order, the layout store or the API. Print keeps one card per row.
- Not built here: project status first (DB-C), unified filter audit (DB-B), map markers (DB-D). CW/TE split is held.
- No migration, no endpoint, no permission change.
