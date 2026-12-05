# Plan note for PR #1525: LS-2 B2: warehouse supplier-return statuses and quarantine-exit kinds as critical lists (migration 1418)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1525-ls-2-b2-warehouse-supplier-return-status.md`.

## Steps
1. Review the changed code listed in the spec note (6 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1418_wh_rma_exit_lists.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
