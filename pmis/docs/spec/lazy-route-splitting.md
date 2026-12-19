# Lazy route splitting (N-020)

Every page behind the staff shell loads as its own chunk. The entry chunk keeps only the login and session-gate screens (Login, Portal, Home, Shell, the password and invitation screens), so the first paint and the sign-in flow are unchanged.

## How
- `src/App.tsx` declares each routed page with `React.lazy` and a `Suspense` boundary (fallback `null`, the same nothing-on-load the shell gates already render).
- Pages imported by more than one route (for example `Messages`, `RegisterBatch`, `Users`) share one chunk through the bundler's normal splitting; nothing is duplicated.
- The login screens, the announcement pop-up and the favicon sync stay eagerly imported: they are on every boot path.

## Behaviour
No behaviour change: same routes, same components, same order. The only visible difference is the bundle: the entry chunk shrinks and each page's code loads on first visit.

## Budgets
Measured after the split: entry chunk 390 kB (111.7 kB gzip, was 1002 kB gzip); 192 route chunks. `tools/bundle-budget.json` lands with N-021 on its own branch; once both are on main the entry budget can return to about 115 kB gzip plus headroom. Per-chunk gzip sums read higher than one bundle because small files compress worse on their own.

## Tests
Existing route and screen tests cover the behaviour; the budget check in CI covers the split.
