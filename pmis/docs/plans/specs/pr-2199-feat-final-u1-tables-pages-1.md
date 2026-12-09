# PR 2199: FINAL-U1 pages batch 1: Delegation..Reconciliation on StandardTable

Status: built in this draft PR (branch `feat/final-u1-tables-pages-1`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- fix the main merge: field-trips.test.ts takes main's relative-date version (the branch's duplicate from_date/to_date removed)
- fix(ci): StdCol text on the batch-1 tables; field-trips window from today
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
- `apps/api/test/field-trips.test.ts`
- `apps/web/src/pages/IntakeReview.test.tsx`
- `apps/web/src/pages/dashboardOwnerAnswers.test.tsx`
- `apps/web/src/pages/phase3b.test.tsx`
- `apps/web/src/pages/profileGridHelpers.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
