# Plan note for PR #1277: Table batch 11: number sequences, sequence versions on StandardTable

Extracted from the diff against `feat/table-batch-10`. It adds no scope. Spec note: `specs/pr-1277-table-batch-11-number-sequences-sequence.md`.

## Steps
1. Review the changed code listed in the spec note (24 runtime file(s), 10 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/table-batch-10`).

## Rollback
Revert the PR. The migration 996_card_mode_defaults.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
