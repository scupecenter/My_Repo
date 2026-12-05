# Plan note for PR #1831: FR-6 step 3: record locks and column locks (1116, 1117)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1831-fr-6-step-3-record-locks-and-column-lock.md`.

## Steps
1. Review the changed code listed in the spec note (23 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1116_record_locks.sql, 1117_record_column_locks.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
