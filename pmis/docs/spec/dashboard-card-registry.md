# Dashboard card registry (N-025, N-055)

`Dashboard.tsx` (about 2,880 lines) is split by a pure move. Behaviour, markup and tests are unchanged.

- `pages/dashboardShared.tsx`: the helpers and small components that sat at module level.
- `pages/dashboardCtx.tsx`: `useDashCtx()`, the page's data and handlers (the former locals). It also holds the load-error view as `errorView`.
- `pages/dashboardCards1..3.tsx`: one function per card, each taking the context.
- `pages/dashboardCards.tsx`: `dashboardCards(ctx)`, the registry of the 27 cards by code, in the order the screen lists them. A new card is one function plus one registry line.
- `pages/Dashboard.tsx`: layout, tabs and the card order only (about 390 lines).

No migration, no endpoint, no setting, no text change. Checked by the existing dashboard web tests (21 files).
