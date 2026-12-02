# Dashboard period compare and pinned filter bar (N-066)

Status: built.

- "Compare with" in the Dashboard filter bar: none, last week (7 days back) or last month (same day one month back, clamped). The Dashboard is read again with the same filters for that earlier reference date and a change chip shows beside the progress figure and each status count ("+2 vs last week"). The choice is the URL parameter `cmp`, so a shared link keeps it; Reset clears it.
- The filter bar already drives every card (region, cluster, scenario, stream, phase, the filter tree, reference date). A "Pin filters" button keeps that one bar in view while the cards scroll. Saved in this browser.

No API, migration or permission change: the earlier read is the existing `GET /dashboard` with `ref_date`, with the same visibility. Later reference dates and dates before the history follow the endpoint's own rules (no chip when the earlier number is missing).

Where: `lib/periodCompare.ts`, `pages/dashboardPeriod.tsx`, `pages/Dashboard.tsx`, `api/dashboard.ts` (`useDashboard` takes an optional enabled flag), EN and AR strings under `dash.compare`, tests in `lib/periodCompare.test.ts` and `pages/dashboard.test.tsx`.

Not in this PR: compare chips on every other card (they read their own endpoints); they can reuse `ChangeChip`.
