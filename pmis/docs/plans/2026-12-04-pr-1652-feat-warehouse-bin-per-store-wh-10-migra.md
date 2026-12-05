# Plan note for PR #1652: feat(warehouse): bin per store (WH-10, migration 1602)

Extracted from the diff against `feat/wh10-pick-list`. It adds no scope. Spec note: `specs/pr-1652-feat-warehouse-bin-per-store-wh-10-migra.md`.

## Steps
1. Review the changed code listed in the spec note (10 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/wh10-pick-list`).

## Rollback
Revert the PR. The migration 1602_wh_item_store_bins.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
