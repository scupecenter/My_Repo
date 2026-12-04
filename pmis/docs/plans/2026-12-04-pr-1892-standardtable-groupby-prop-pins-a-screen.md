# Plan note for PR #1892: StandardTable: groupBy prop pins a screen grouping, dynamic-column test

Extracted from the diff against `feat/table-batch-43`. It adds no scope. Spec note: `specs/pr-1892-standardtable-groupby-prop-pins-a-screen.md`.

## Steps
1. Review the changed code listed in the spec note (9 runtime file(s), 6 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/table-batch-43`).

## Rollback
Revert the PR. The migration 0996_card_mode_defaults.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
