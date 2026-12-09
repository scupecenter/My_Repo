# PR 2171: test(S-3): 429 enforcement tests for search, export and import, and nginx rate-limit zone check

Status: built in this draft PR (branch `test/s3-rate-limit-enforcement`). CI is the gate; the writer of this note ran nothing locally.
Type: Tests only.

## What it does
- test(S-3): 429 enforcement tests for search, export and import, and nginx rate-limit zone check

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
- `apps/api/test/heavy-rate-limits.test.ts`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
