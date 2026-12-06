# PR 2217: feat(settings): register required-field policy - Arabic plural forms of the missing-count toast + required swi

Status: built in this draft PR (branch `feat/settings-register-required`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- docs(handover): log the required-switch strings and tests (RULE-63)
- feat(settings): register required-field policy - Arabic plural forms of the missing-count toast + required switch tests (SET-PROP-12)

## Where it changes
Web screens and components:
- none

API code:
- none

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: none.

## Language
New EN keys: 0. New AR keys: 4. EN and AR counts differ, check before merge.

## Tests
- `apps/web/src/pages/registerColumns.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
