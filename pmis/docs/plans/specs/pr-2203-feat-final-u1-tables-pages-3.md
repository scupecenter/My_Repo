# PR 2203: FINAL-U1 pages batch 1: Delegation..Reconciliation on StandardTable

Status: built in this draft PR (branch `feat/final-u1-tables-pages-3`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- FINAL-U1 pages batch 3: Workload + online sessions log on StandardTable
- FINAL-U1 pages batch 2: Roles..Users on StandardTable
- FINAL-U1 pages batch 1: Delegation..Reconciliation on StandardTable

## Where it changes
Web screens and components:
- `apps/web/src/pages/Delegation.tsx`
- `apps/web/src/pages/Departments.tsx`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/IntakeReview.tsx`
- `apps/web/src/pages/ManualItems.tsx`
- `apps/web/src/pages/NewSite.tsx`
- `apps/web/src/pages/OnlineNow.tsx`
- `apps/web/src/pages/Profiles.tsx`
- `apps/web/src/pages/Reconciliation.tsx`
- `apps/web/src/pages/Roles.tsx`
- and 6 more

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
- `apps/web/src/pages/IntakeReview.test.tsx`
- `apps/web/src/pages/dashboardOwnerAnswers.test.tsx`
- `apps/web/src/pages/emptyStates.test.tsx`
- `apps/web/src/pages/peopleMerge.test.tsx`
- `apps/web/src/pages/peopleRealShapes.test.tsx`
- `apps/web/src/pages/phase3b.test.tsx`
- `apps/web/src/pages/profileGridHelpers.test.tsx`
- `apps/web/src/pages/roleDialogTabs.test.tsx`
- and 2 more

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
