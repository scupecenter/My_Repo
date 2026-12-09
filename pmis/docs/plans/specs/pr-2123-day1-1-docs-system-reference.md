# PR 2123: docs: the system is the reference for the Master layout and templates, not an Excel file (DAY1-1 step 2)

Status: built in this draft PR (branch `day1-1/docs-system-reference`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- docs: spec,plan for PR #2123 (spec/plan/HANDOVER/fragment completeness)
- test(api): field trips dots test dates counted from today (same fix as #2693)
- docs: HANDOVER row (PR #2123)
- Drop the instruction-file line (no edits to instruction files); the docs README and the contract line carry the rule
- docs: the system is the reference for the Master layout and templates, not an Excel file (DAY1-1 step 2)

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

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
