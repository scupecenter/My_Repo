# Plan note for PR #1609: WH-29: Automation overview and skipped-export notices

Extracted from the diff against `eng4-daily-plan-pm-auto`. It adds no scope. Spec note: `specs/pr-1609-wh-29-automation-overview-and-skipped-ex.md`.

## Steps
1. Review the changed code listed in the spec note (26 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`eng4-daily-plan-pm-auto`).

## Rollback
Revert the PR. The migration 1514_export_skip_notify.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
