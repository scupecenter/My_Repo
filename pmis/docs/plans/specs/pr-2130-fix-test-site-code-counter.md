# PR 2130: Tests: counter instead of a random suffix for per-call codes (flaky duplicate site_code)

Status: built in this draft PR (branch `fix/test-site-code-counter`). CI is the gate; the writer of this note ran nothing locally.
Type: Tests only.

## What it does
- docs: spec,plan for PR #2130 (spec/plan/HANDOVER/fragment completeness)
- test(api): field trips dots test dates counted from today (same fix as #2693)
- docs: Arabic changelog fragment + HANDOVER row (PR #2130)
- Tests: counter instead of a random suffix for per-call codes (flaky duplicate site_code)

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
- `apps/api/test/daily-plan-template.test.ts`
- `apps/api/test/daily-plan.test.ts`
- `apps/api/test/documents-snags-p6.test.ts`
- `apps/api/test/f3-view-filters.test.ts`
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/master-sources.test.ts`
- `apps/api/test/site-master-rows.test.ts`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
