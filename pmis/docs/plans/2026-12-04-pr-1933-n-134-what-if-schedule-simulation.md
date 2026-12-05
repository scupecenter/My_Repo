# Plan note for PR #1933: N-134: What-if schedule simulation

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1933-n-134-what-if-schedule-simulation.md`.

## Steps
1. Review the changed code listed in the spec note (17 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 2680_what_if_switch.sql, 2681_what_if_scenarios.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
