# PR 2662: feat(dashboard): loading skeleton (FINAL-D5)

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Type: Behavior change (API and/or web code).

## What it does
- docs(spec): correct the role views status of the D5 spec
- fix(web): skip canvas charts when no 2d context (jsdom zrender flake)
- feat(dashboard): loading skeleton (FINAL-D5)

## Where it changes
Web screens and components:
- `apps/web/src/components/EChart.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/DashboardSkeleton.tsx`

API code:
- none

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: none.

## Language
New EN keys: 0. New AR keys: 0.

## Tests
- `apps/web/src/pages/DashboardSkeleton.test.tsx`
- `apps/web/src/pages/dashboardPins.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.

## Done (verified 2026-12-09)

- Dashboard loading skeleton: apps/web/src/pages/DashboardSkeleton.tsx and DashboardSkeleton.test.tsx on main.
- Chart component skips canvas when no 2d context: apps/web/src/components/EChart.tsx on main.
- The spec status correction and the PR itself (#2662): content carried on main; the open PR can be closed or rebased.
