# PR 2133: Backfill CHANGELOG entries for 20 merged PRs of 2026-11-27/28 (#200-#499 range check)

Status: built in this draft PR (branch `docs/changelog-backfill-200-499`). CI is the gate; the writer of this note ran nothing locally.
Type: Tests only.

## What it does
- docs: spec,plan for PR #2133 (spec/plan/HANDOVER/fragment completeness)
- docs(changelog): move the CHANGELOG.md backfill entries into fragments (CHANGELOG.md reverted to main, no text lost)
- test(api): field trips dots test dates counted from today (same fix as #2693)
- docs: HANDOVER row (PR #2133)
- Backfill CHANGELOG entries for 20 merged PRs of 2026-11-27/28 (#200-#499 range check)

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
