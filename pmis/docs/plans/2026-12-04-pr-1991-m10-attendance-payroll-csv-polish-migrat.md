# Plan note for PR #1991: M10 Attendance: payroll CSV polish (migration 2270)

Extracted from the diff against `feat/m9-attendance-approvals`. It adds no scope. Spec note: `specs/pr-1991-m10-attendance-payroll-csv-polish-migrat.md`.

## Steps
1. Review the changed code listed in the spec note (9 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/m9-attendance-approvals`).

## Rollback
Revert the PR. The migration 202701021415_attendance_payroll.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
