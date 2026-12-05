# Plan note for PR #1876: Contractor merge: merge a duplicate contractor into the one that stays (re-land of #927, migration 1851)

Extracted from the diff against `di/reland/di5-merge-gate`. It adds no scope. Spec note: `specs/pr-1876-contractor-merge-merge-a-duplicate-contr.md`.

## Steps
1. Review the changed code listed in the spec note (12 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`di/reland/di5-merge-gate`).

## Rollback
Revert the PR. The migration 1851_contractor_merge.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
