# PR 2810: fix(web): wide tables in custom factors and site compare scroll inside their own box at 390px

Status: built in this draft PR (branch `mobile/table-scroll-wrap`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- fix(web): wide tables in custom factors and site compare scroll inside their own box at 390px

## Where it changes
Web screens and components:
- `apps/web/src/components/CustomFactorsSettings.tsx`
- `apps/web/src/components/SiteCompare.tsx`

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
- `apps/web/src/components/tableScrollWrap.test.ts`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
