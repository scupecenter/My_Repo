# Plan note for PR #1990: M9 Attendance: off-site approval workflow (migration 2260)

Extracted from the diff against `feat/m8-attendance-shifts`. It adds no scope. Spec note: `specs/pr-1990-m9-attendance-off-site-approval-workflow.md`.

## Steps
1. Review the changed code listed in the spec note (11 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/m8-attendance-shifts`).

## Rollback
Revert the PR. The migration 2260_attendance_approvals.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
