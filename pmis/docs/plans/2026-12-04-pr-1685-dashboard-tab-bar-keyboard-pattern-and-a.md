# Plan note for PR #1685: Dashboard tab bar: keyboard pattern and a reachable unavailable reason (DB-T)

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.


Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1685-dashboard-tab-bar-keyboard-pattern-and-a.md`.

## Steps
1. Review the changed code listed in the spec note (1 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Dashboard tab bar keyboard pattern: arrows (reversed in RTL), Home, End | pages/Dashboard.tsx lines 621 to 628; pages/dashboardTabsA11y.test.tsx |
| 2 | Unavailable tab is aria-disabled with a reachable reason on its title; click does nothing; tab order skips it | pages/Dashboard.tsx line 1214; dashboardTabsA11y.test.tsx |
| 3 | Test file dashboardTabsA11y.test.tsx | exists on main |
