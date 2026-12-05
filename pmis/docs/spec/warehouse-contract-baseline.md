# B1: one contract baseline (warehouse)

Status: draft. Migration 3270, contract 0.15.3270. Setting `warehouse.contract_baseline`, key `boq_wins`, ON by default.

## Problem
`warehouse_items.contract_qty` (0026) and the Contract Quantities (BOQ) register `contract_boq` (1130) both hold a contract quantity per item. Two baselines drift apart.

## Decision built
`contract_boq` is the baseline. `wh_contract_qty(item)` returns the total `contract_qty` of the item's approved, current `contract_boq` lines (`data.warehouse_item_id` = the item) with source `boq`; with no such line it returns the quantity typed on the item with source `item`.
- No data is lost: `warehouse_items.contract_qty` is not dropped, not rewritten and stays editable; it is the fallback and the record of what was typed. No BOQ record is created by the migration (creating register records would bypass approval).
- No widening: a user who cannot view `contract_boq` (`wf_actor_regions('contract_boq','view')` empty) gets the typed quantity; regional viewers only count lines of their regions or global lines.
- One primary item code per stock: a BOQ line links the primary item. Variant codes are aliases of that item and share its quantity, so matching keys in B2 and I1 are the primary item.
- Switch OFF: the item list shows the typed quantity exactly as before.

## Interface
- SQL: `wh_contract_qty(uuid) -> (qty numeric, source text)`, `contract_baseline_state()`, `admin_set_contract_baseline(jsonb, text, integer)`; audit `contract_baseline_update`.
- API: `GET/PUT /warehouse/contract-baseline/settings`; `GET /warehouse/items` gains read-only `contract_qty_source` (`boq` | `item` | null) and `contract_qty` now carries the effective value.
- Web: Settings card (EN and AR, Settings > Workflow > Approval levels), a Contract qty column with a BOQ chip in the item list.

## Not in this PR (named, with owner of the follow-up)
`dash_build_items` (543) and `finance-controls` still read their own sources; they move to `wh_contract_qty` in B2, which reads the same function.

## Plan and tests
Tests: web card test and sign-in endpoint list (run). DB test `apps/api/test/contract-baseline.test.ts` (BOQ line wins, typed fallback, switch OFF, no BOQ view right). SQL and API not run in the builder environment (no database, no installed API dependencies): run in CI.
