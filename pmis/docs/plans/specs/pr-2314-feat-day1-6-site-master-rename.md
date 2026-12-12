# PR 2314: DAY1-6: rename the last Site 360 nav label to Site Master (en+ar), docs updated

Status: built in this draft PR (branch `feat/day1-6-site-master-rename`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- Revert spec note for #2314 (skip-list item DAY1-6)
- Spec note for #2314 (facts from the diff)
- DAY1-6: rename the last Site 360 nav label to Site Master (en+ar), docs updated

## Where it changes
Web screens and components:
- `apps/web/src/components/Sidebar.tsx`

API code:
- none

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: none.

## Language
New EN keys: 1. New AR keys: 1.

## Tests
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
