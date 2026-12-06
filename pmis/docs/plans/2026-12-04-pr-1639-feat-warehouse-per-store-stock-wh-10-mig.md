# Plan note for PR #1639: feat(warehouse): per-store stock (WH-10, migration 1594)

Extracted from the diff against `feat/warehouse-lots-receipt-item7`. It adds no scope. Spec note: `specs/pr-1639-feat-warehouse-per-store-stock-wh-10-mig.md`.

## Steps
1. Review the changed code listed in the spec note (16 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/warehouse-lots-receipt-item7`).

## Rollback
Revert the PR. The migration 1540_wh_stores.sql, 1594_wh_store_stock.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
