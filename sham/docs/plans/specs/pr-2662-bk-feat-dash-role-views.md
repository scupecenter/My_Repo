# PR 2662: feat(dashboard): loading skeleton (FINAL-D5)

Status: built in this draft PR (branch `bk/feat-dash-role-views`). CI is the gate; the writer of this note ran nothing locally.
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
