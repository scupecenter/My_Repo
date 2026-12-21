# PR 2611: fix(web): access screens refresh and error states

Status: built in this draft PR (branch `fix/access-screens-gaps`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- fix(web): access screens refresh and error states

## Where it changes
Web screens and components:
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/pages/Profiles.tsx`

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
- `apps/web/src/pages/accessScreensGaps.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
