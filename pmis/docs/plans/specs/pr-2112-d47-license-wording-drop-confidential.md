# PR 2112: D47, LICENSE wording, drop "confidential"

Status: built. One word in `LICENSE`, plus a test date fix. No product code, no migration, no contract change.

## Problem
The third line of `LICENSE` read "proprietary and confidential". The owner decided that the licence text should not say "confidential" (decision D47). "All rights reserved" and "proprietary" stay.

## Change
- `LICENSE`: "proprietary and confidential" becomes "proprietary".
- `apps/api/test/field-trips.test.ts`: the plan-row dots test used the fixed dates 2026-12-01 to 2026-12-03. Once the calendar passed them the waiting dots read red instead of yellow, and the test failed with no product change. The dates are now counted from today (`inDays(3)` to `inDays(5)`).
- An Arabic changelog fragment records the licence wording.

## Decisions
- Wording only. No change to who may use or copy the code.
- The test fix is in this PR because it was red on every branch from the day the fixed dates passed.

## Not done
Nothing else in the repository was reworded. The licence checker (`tools/checks/check-licenses.sh`) is untouched.

## Tests
`field-trips.test.ts` runs as before with moving dates. CI runs the licence checker.
