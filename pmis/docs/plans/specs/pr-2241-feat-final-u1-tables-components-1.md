# PR 2241: FINAL-U1 components batch 1 (wip): StageTimes, WorkflowLocks, PlanBaselines, SiteMap on StandardTable

Status: built in this draft PR (branch `feat/final-u1-tables-components-1`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- FINAL-U1 components batch 1: Arabic fragment
- FINAL-U1 components batch 1 (wip): dashboardCompare regions+contractors on StandardTable
- FINAL-U1 components batch 1 (wip): dashboardPhase on StandardTable
- FINAL-U1 components batch 1 (wip): dashboardOps shortages, dashboardScorecard worst, dashboardStock (rowExpand) on StandardTable
- FINAL-U1 components batch 1 (wip): StageTimes, WorkflowLocks, PlanBaselines, SiteMap on StandardTable

## Where it changes
Web screens and components:
- `apps/web/src/components/PlanBaselines.tsx`
- `apps/web/src/components/SiteMap.tsx`
- `apps/web/src/components/StageTimes.tsx`
- `apps/web/src/components/WorkflowLocks.tsx`
- `apps/web/src/pages/dashboardCompare.tsx`
- `apps/web/src/pages/dashboardOps.tsx`
- `apps/web/src/pages/dashboardPhase.tsx`
- `apps/web/src/pages/dashboardScorecard.tsx`
- `apps/web/src/pages/dashboardStock.tsx`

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
- `apps/web/src/components/PlanBaselines.test.tsx`
- `apps/web/src/pages/dashboardCompare.test.tsx`
- `apps/web/src/pages/dashboardPhase.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
