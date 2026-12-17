# R-1: the warehouse item of a Contract Quantities line is a checked link

Status: open PR. Migration 3310 (contract 0.15.3310). Independent of #1951 (B1) in code; it protects the key B1 and #980 match on.

## Problem
`contract_boq.warehouse_item_id` (migration 1130) was free text. B1 matches it by the item id, so a typo silently dropped the line from the contract baseline and from the reconciliation, with no error and no report (warehouse_items is not a register, so register_links cannot check it).

## Change
- Picker: in the Contract Quantities form the field is a select of the active warehouse items (primary item; variants are aliases, Q2). The stored value is the item id. A stored value that is no item stays visible and marked "Not a warehouse item (fix it)". EN+AR, works on mobile (native select).
- Entry-time check (the 0407 hand-written trigger pattern, like `register_link_rules`): while the row is in entry and only when the value changed, the value must be the id of an active warehouse item, else 422 `validation_failed` / `link_not_found` on `/data/warehouse_item_id`. Empty stays allowed (a line may not map to stock). Old rows are never refused, because only a changed value is checked.
- Verify report: `contract_boq_item_orphans()` counts current lines as matched, orphan (the id is no warehouse item) or blank, and lists the orphan lines. Read only, no data rewritten; a person fixes each orphan. Operator and ops use only: no grant to the application role (same as `register_link_orphans()`).

## Access and schema
No right widened. New schema for Ahmed: trigger `b_contract_boq_item` on register_records (BEFORE INSERT OR UPDATE OF data, state, only contract_boq rows) and two functions, `contract_boq_item_rule` and `contract_boq_item_orphans`, both owned by the definer role and not granted to the application role. No table, column, policy, role or permission key.

## Not run
SQL and API were not run in the builder environment (no database or dependencies). Web: picker test passes.
