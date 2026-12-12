# Warehouse movement lines as a register field (migration 4225)

## Context

The registers best-practice review (§1.4 A-all-2) found that warehouse line
items live outside `register_fields`: the store is `wh_movements` +
`wh_movement_lines` (0026:147-169), with serialised stock in
`warehouse_serials` / `warehouse_site_qty` (0001_init). The register field
model did not cover the lines at all.

## Decision: document + wire, NOT a store move

Moving the store into `register_records.data` was rejected. `wh_create_movement`
(0026:352) validates lines more strictly than the generic model, and the store
drives stock postings, reservations, serials and quarantine — rewriting that
into the generic model would be riskier, not cleaner. Instead the lines become
a first-class field on the warehouse register:

1. **A derived `child_list` field `warehouse.movement_lines`** (section
   `Lines`, sort 70, in the list). Derived, so the write path stays
   `wh_create_movement`: `reg_clean_data` refuses derived fields, so nobody
   can type lines through the register form.
2. **`reg_data_for` injects the live lines on read.** It is the shared
   read-time resolver — the generic register read, templates and the filter
   catalogue all call it — so one change wires the lines into the list, the
   drawer, templates and exports. `tpl_columns_core` already includes
   `child_list` fields in template columns (marked derived), so the field also
   reaches templates without further work.

The item is carried as its **code**, matching the established warehouse_item
display convention (the item code; the server keeps the item's id), so no web
or API change is needed: the standard child_list rendering shows the code as
text. Serials are carried comma-joined.

## Validation mapping

Each child_list column rule is enforced by the `wh_create_movement` check
behind it — the field is the display model of rules that already exist:

| Column | Rule | Enforced by `wh_create_movement` |
|---|---|---|
| item_code (required) | the item exists and is active | item lookup by code, active check |
| qty (required, number) | format, positivity, whole units for pcs/set | qty validation |
| qty_approved (number) | >= qty, issue-only | qty_approved check |
| condition (list_code Condition) | Good / Faulty / Damaged, return-only | condition check |
| serials (text) | count matches qty, unique, in stock | DQ19 serials checks |
| max_rows 500 | at most 500 lines per movement | the API line cap (500) |

## What stays where it is

- **Stock postings** still happen on final approval in the warehouse service,
  from `wh_movement_lines`.
- **Serialised stock** stays in `warehouse_serials` / `warehouse_site_qty`
  (derived per-site stock); the lines carry the serials of each movement, not
  the stock ledger.
- **Writes** stay in `wh_create_movement` and the warehouse service; this PR
  adds no write path.

## Safety

The `reg_data_for` patch is applied in place (same pattern as 0956): it reads
the function definition, inserts one `ELSIF p_key = 'warehouse'` branch
before the closing `END IF`, and raises if the anchor is gone, so a silent
no-op is impossible. It touches no other line, and it composes with the
currency patch in 4223, which touches a different line (4223 < 4225, so 4223
applies first). The field is marked `is_system` with the 0095 reason, so it
cannot be deleted, deactivated or re-typed from the admin UI.

## Verification

- `pmis/apps/api/test/warehouse-movement-lines.test.ts`: asserts the field
  exists as a derived child_list with the five columns, that `reg_data_for`
  returns an empty lines array for a warehouse record with no movement, and
  that it injects the movement's lines (item code, qty, qty_approved,
  condition, serials) for a record with a posted movement.
- Manual: open a warehouse record with a posted movement; the Lines section
  shows the movement's lines read-only, with the same values the warehouse
  screen shows.
