# Plan note for PR #1595: WH-16: ENG-12 follow-ups (timesheet load, drawer, dashboard card, export, notices, suggestions, copy last week)

Extracted from the diff against `eng12`. It adds no scope. Spec note: `specs/pr-1595-wh-16-eng-12-follow-ups-timesheet-load-d.md`.

## Steps
1. Review the changed code listed in the spec note (35 runtime file(s), 6 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`eng12`).

## Rollback
Revert the PR. The migration 1452_time_tracking.sql, 1520_time_followups.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
