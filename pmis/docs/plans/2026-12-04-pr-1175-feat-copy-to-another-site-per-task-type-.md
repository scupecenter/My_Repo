# Plan note for PR #1175: feat: copy to another site per task type and instance number (on #1174)

Extracted from the diff against `feat/e9-repeatable-tasks`. It adds no scope. Spec note: `specs/pr-1175-feat-copy-to-another-site-per-task-type-.md`.

## Steps
1. Review the changed code listed in the spec note (27 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/e9-repeatable-tasks`).

## Rollback
Revert the PR. The migration 1148_repeatable_tasks.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
