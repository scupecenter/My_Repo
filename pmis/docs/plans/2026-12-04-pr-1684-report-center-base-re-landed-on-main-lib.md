# Plan note for PR #1684: Report Center base re-landed on main (library, page, PDF, send, schedules, settings, ranking)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1684-report-center-base-re-landed-on-main-lib.md`.

## Steps
1. Review the changed code listed in the spec note (31 runtime file(s), 11 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 202701021430_report_deliveries.sql, 202701021431_report_schedules.sql, 202701021432_report_settings.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
