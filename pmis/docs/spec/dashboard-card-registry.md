# Dashboard card registry (N-025, N-055)

`Dashboard.tsx` (then 2,860 lines, 3,111 on main when merged) is split by a pure move. Behaviour, markup and tests are unchanged.

- `pages/dashboardShared.tsx`: the helpers and small components that sat at module level.
- `pages/dashboardCtx.tsx`: `useDashCtx()`, the page's data and handlers (the former locals). It also holds the load-error view as `errorView`.
- `pages/dashboardCards1..3.tsx`: one function per card, each taking the context.
- `pages/dashboardCards4.tsx`: the cards main added after the split was cut (pinned cards, activity calendar, hub cards, KPI disciplines, warehouse stock, invoices, warehouse and stale lists).
- `pages/dashboardCards.tsx`: `dashboardCards(ctx)`, the registry of the the cards by code, in the order the screen lists them. A new card is one function plus one registry line.
- `pages/Dashboard.tsx`: layout, tabs and the card order only (about 390 lines).

No migration, no endpoint, no setting, no text change. Checked by the existing dashboard web tests (21 files).
