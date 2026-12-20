# PR 2204: FINAL-U1 pages 4: JobRuns, MailDelivery, ActivityReport, Library Forms on StandardTable

Status: built in this draft PR (branch `feat/final-u1-pages-4`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- test(api): field trips dots test dates counted from today (same fix as #2693)
- FINAL-U1 pages 4: JobRuns, MailDelivery, ActivityReport, Library Forms on StandardTable

## Where it changes
Web screens and components:
- `apps/web/src/pages/library/Forms.tsx`
- `apps/web/src/pages/logs/ActivityReport.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/pages/logs/MailDelivery.tsx`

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
- `apps/web/src/pages/library.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
