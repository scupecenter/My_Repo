# Plan note for PR #1579: feat(warehouse): lots with expiry on the receipt dialog (item 7, stacked on #1565)

Extracted from the diff against `feat/warehouse-serial-valuation`. It adds no scope. Spec note: `specs/pr-1579-feat-warehouse-lots-with-expiry-on-the-r.md`.

## Steps
1. Review the changed code listed in the spec note (18 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/warehouse-serial-valuation`).

## Rollback
Revert the PR. The migration 1510_warehouse_lots.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
