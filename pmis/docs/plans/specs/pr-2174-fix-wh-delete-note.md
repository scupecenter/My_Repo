# PR 2174: fix(warehouse): delete-note wording matches the real hard delete (EN+AR)

Status: built in this draft PR (branch `fix/wh-delete-note`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- test(api): field trips dots test dates counted from today (same fix as #2693)
- warehouse: the delete dialog title says Delete item, not Hide item (EN+AR)
- warehouse: the delete button says Delete, not Hide (EN+AR); the dialog title kept as-is
- fix(warehouse): delete-note wording matches the real hard delete (EN+AR)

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
New EN keys: 3. New AR keys: 3.

## Tests
- `apps/api/test/field-trips.test.ts`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
