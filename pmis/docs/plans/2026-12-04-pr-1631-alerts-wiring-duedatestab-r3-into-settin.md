# Plan note for PR #1631: Alerts wiring: DueDatesTab (R3) into Settings > Alerts

Extracted from the diff against `feat/due-dates-r3`. It adds no scope. Spec note: `specs/pr-1631-alerts-wiring-duedatestab-r3-into-settin.md`.

## Steps
1. Review the changed code listed in the spec note (2 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/due-dates-r3`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
