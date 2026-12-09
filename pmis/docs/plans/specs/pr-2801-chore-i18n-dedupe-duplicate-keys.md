# PR 2801: chore(i18n): remove the duplicate keys whose values are identical (reply, na_short, na_hint, empty_filtered)

Status: built in this draft PR (branch `chore/i18n-dedupe-duplicate-keys`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- chore(i18n): merge the two card_tools objects into one (the later one already has every key)
- chore(i18n): remove the duplicate keys whose values are identical (reply, na_short, na_hint, empty_filtered)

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
New EN keys: 0. New AR keys: 0.

## Tests
- none

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
