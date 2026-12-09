# Plan note for PR #1989: M8 Attendance: shifts and the holiday calendar (migration 2250)

Extracted from the diff against `feat/m4-attendance`. It adds no scope. Spec note: `specs/pr-1989-m8-attendance-shifts-and-the-holiday-cal.md`.

## Steps
1. Review the changed code listed in the spec note (10 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/m4-attendance`).

## Rollback
Revert the PR. The migration 2250_attendance_shifts_holidays.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
