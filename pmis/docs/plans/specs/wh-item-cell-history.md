# Spec: Warehouse item cell history (item 30.4)

## Goal
Extend the shared cell history (Audit Log popover) from register tables and the Task grid to the
Warehouse > Items grid, so an item field's past values are one hover away.

## Behaviour
- No switch: the button appears on hover or keyboard focus of the cell (always on touch),
  for Audit Log readers only, as the ta5 spec says.
- Audience: only people who can read the Audit Log get the buttons (FieldHistory self-gates).
- Cells covered: code, name (the language-active name field), unit, category, serial-tracked,
  status, and each custom column (field = the custom column code).
- Field names follow the audit rows: `entity_type = 'warehouse_item'`, `entity_id = item id`;
  custom-column changes are stored flattened one level (`custom.<x>` -> `x`).

## Tests
- `apps/web/src/pages/warehouse.test.tsx`: off shows no buttons; on + audit reader shows buttons
  and opens the popover; on + non-reader shows none.
- `apps/web/e2e/warehouse-item-cell-history.spec.ts`: EN and AR, popover open.

## Rollout
Off by default; each person turns it on under Settings > Screens > Interface. No migration,
no server change.
