# Plan note for PR #1597: Plan row to Work link (PW-1): work type, task checklist, carry-over

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1597-plan-row-to-work-link-pw-1-work-type-tas.md`.

## Steps
1. Review the changed code listed in the spec note (16 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1533_plan_row_tasks.sql, 1534_plan_work_doors.sql, 1535_plan_work_carry.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
