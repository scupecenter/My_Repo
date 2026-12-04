# PR 2148: chore: remove three local-only dev files

Status: built in this draft PR (branch `chore/remove-local-dev-files`). CI is the gate; the writer of this note ran nothing locally.
Type: Tests only.

## What it does
- docs: spec,plan for PR #2148 (spec/plan/HANDOVER/fragment completeness)
- test(api): field trips dots test dates counted from today (same fix as #2693)
- chore: remove three local-only dev files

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
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/gs-nobuild.local.ts`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
