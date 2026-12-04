# Plan note for PR #1154: feat(finance-hub): editable budget categories

Extracted from the diff against `feat/equipment-cost`. It adds no scope. Spec note: `specs/pr-1154-feat-finance-hub-editable-budget-categor.md`.

## Steps
1. Review the changed code listed in the spec note (31 runtime file(s), 13 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/equipment-cost`).

## Rollback
Revert the PR. The migration 1051_dash_index_texts.sql, 1052_dash_ops_cpi.sql, 1053_contract_value.sql, 1054_po_value.sql, 1055_equipment_cost.sql, 1056_budget_category.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
