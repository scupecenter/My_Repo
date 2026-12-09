# Plan note for PR #1565: Warehouse: serial lookup and optional valuation (items 8 and 9, migration 1497)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1565-warehouse-serial-lookup-and-optional-val.md`.

## Steps
1. Review the changed code listed in the spec note (22 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1497_warehouse_valuation.sql, 1630_order_lines.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
