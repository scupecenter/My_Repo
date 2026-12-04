# Plan note for PR #1967: feat(warehouse): cycle counting (WH-CNT, 3520)

Extracted from the diff against `feat/wh-bins-locations`. It adds no scope. Spec note: `specs/pr-1967-feat-warehouse-cycle-counting-wh-cnt-352.md`.

## Steps
1. Review the changed code listed in the spec note (17 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/wh-bins-locations`).

## Rollback
Revert the PR. The migration 1491_warehouse_item_bins.sql, 3520_warehouse_cycle_counts.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
