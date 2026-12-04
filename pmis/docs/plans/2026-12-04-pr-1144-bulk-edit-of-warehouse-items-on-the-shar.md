# Plan note for PR #1144: Bulk edit of warehouse items on the shared flow

Extracted from the diff against `feat/table-features`. It adds no scope. Spec note: `specs/pr-1144-bulk-edit-of-warehouse-items-on-the-shar.md`.

## Steps
1. Review the changed code listed in the spec note (18 runtime file(s), 6 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/table-features`).

## Rollback
Revert the PR. The migration 1108_table_features.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
