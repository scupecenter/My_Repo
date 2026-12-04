# PR 2191: FINAL-U1 batch 2: as-built items, companies onboarding, score ranking, contractor performance and mismatch on 

Status: built in this draft PR (branch `feat/final-u1-tables-2`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- fix(web): as-built name/unit cells fall back to empty text (strict null check)
- FINAL-U1 batch 2: as-built items, companies onboarding, score ranking, contractor performance and mismatch on StandardTable

## Where it changes
Web screens and components:
- `apps/web/src/pages/AsBuiltItems.tsx`
- `apps/web/src/pages/CompaniesOnboarding.tsx`
- `apps/web/src/pages/CompanyScoreRanking.tsx`
- `apps/web/src/pages/ContractorPerformance.tsx`
- `apps/web/src/pages/ContractorsReports.tsx`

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
- `apps/web/src/pages/contractorPerformance.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
