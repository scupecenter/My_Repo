# Plan note for PR #1261: feat(dashboard): hub tile for orders to check (FINAL-D1, stacked on #1229 #1258)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1261-feat-dashboard-hub-tile-for-orders-to-ch.md`.

## Steps
1. Review the changed code listed in the spec note (70 runtime file(s), 23 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1051_dash_index_texts.sql, 1052_dash_ops_cpi.sql, 1053_contract_value.sql, 1054_po_value.sql, 1055_equipment_cost.sql, 1056_budget_category.sql, 1062_finance_cost_view.sql, 1235_dash_hub_cards.sql, 1452_time_tracking.sql, 1840_time_cost_rates.sql, 673_budget_cost.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
