# Calculated columns on registers (XL-6)

A read-only column per register whose value is computed from the same record's other fields: budget remaining, unit price times quantity, days between two dates. Defined once for the register by its manager, computed by the server at read time, never typed and never stored.

## Principles

- **Read-only and record-local.** A calculated column reads only fields of the same record. It is never an edit target: the one-cell save, the batch edit, the range paste/fill and the import never write it.
- **Computed at read, inside the caller's scope.** The value is computed in the same SQL read the register list already runs, under the same register read right and region scope. Nothing is stored, so a formula change takes effect everywhere at once and nothing goes stale.
- **Access rule (ClickUp's):** a reader who may not read a field the formula uses sees no result for the column, never the value.
- **Reuse, no parallel mechanism.** The server sort of 0.15.1373, the server totals of 0.15.1376, the conditional formatting of 0.15.590/0.15.1380 and the column menu all treat a calculated column like a number column; the grid needs no second path.
- **Settings for everything (standing owner instruction).** A system switch in Settings > Screens > Tables governs the feature; the definitions live with the register's fields in Settings > Registers.

## Benchmark (2026-12-01)

- **monday.com — Formula Column** (support.monday.com, "The Formula Column"): a board-level read-only column with a formula builder (functions, constants, math symbols); plan-gated; documents which column types are compatible. Takeaway: schema-level, read-only, an explicit builder instead of free text.
- **ClickUp — Formula Fields** (help.clickup.com, "Create a Formula Field"): custom-field formulas; a reader must have access to every field the formula uses or sees no result; volatile formulas (TODAY()) cannot be sorted, filtered or grouped; guests cannot create fields. Takeaway: the access rule and the no-volatile-functions line.
- **Jira — formula fields** (support.atlassian.com, "Create a formula field"): native; add/subtract/multiply/divide over number fields, aggregate functions, rounding, date-difference style outputs; usable in the list view, the board and search. Takeaway: basic arithmetic plus a date difference covers the real cases; keep the operator set small.
- **Linear — no equivalent by design**: Linear refuses custom fields entirely (its "clarity over everything" stance). The counterpoint: a register here is a data grid, so the Monday/ClickUp/Jira direction fits; we keep the v1 operator set deliberately small.

## Design

### S1 - The formula model

A formula is a JSON tree, never free text and never SQL:

```json
{ "op": "div", "args": [ { "field": "paid_amount" }, { "field": "contract_value" } ] }
```

- Operators v1: `add`, `sub`, `mul`, `div`, `round` (with a `decimals` constant 0-4), `days_between` (two date fields; null when either side is empty). Arguments: field references and numeric constants.
- Field references must be fields of the same register; `add/sub/mul/div/round` take number fields, `days_between` takes date fields. A reference to another register, to a system column or to a calculated column itself is rejected at definition time.
- Result type is always numeric (a count of days for `days_between`), so every numeric grid feature applies without a type matrix.
- Division by zero and any empty input give null, never an error.
- Guards: depth at most 8, at most 12 field references, code `^[a-z][a-z0-9_]{0,40}$` (the register_fields shape). Validation is server-side at definition time; the stored tree is what runs.

### S2 - The definition surface

Settings > Registers > the register > Fields gains a "Calculated columns" section: code, English label (required), Arabic label, the formula builder (pick an operator, pick fields, constant inputs; a read-back line in English and Arabic shows the formula in words), order and the active flag. Defining or changing one needs the same right as editing the register's fields today and is recorded like those changes. No new right.

### S3 - The read path

`GET /registers/{register_key}/records` computes the active calculated columns of the register for the returned page, in the same permitted and filtered scope as the list itself. The definition travels in the register definition payload (`calculated: [...]`), the values in a per-record `calc` map keyed by code, so `data` stays exactly the typed fields and every write path is untouched. A formula that references a field the caller may not read yields null for that caller.

### S4 - The grid and saved views

A calculated column is a column with the id `c:code` (the `f:`/`c:` split keeps field columns and computed columns unmistakable). The column menu of the grid lists it (show, hide, pin, width, order); saved views may carry `c:code` in `columns.order`/`hidden`/`width` and in `sort` (the 0.15.1373 whitelist extends to active calculated columns, number semantics, blanks last). Conditional formatting rules (0.15.590, the scale/databar kinds of 0.15.1380) accept `c:code`; the totals row (0.15.1376) totals it (sum in the cell, count/sum/average in the tooltip) within the same scope. Export and the c1 range copy carry the displayed (formatted) value; the c2/c3 paste and fill-down skip the column as read-only.

### S5 - Sort and filter boundaries (v1)

- Sort: yes, server-side like a number column.
- The b2 AutoFilter value checklist: NO for calculated columns in v1 (a distinct scan over computed values is the one expensive read; the checklist simply does not offer the column).
- Number-range filtering on a calculated column: NO in v1; the advanced filter does not list it.

### S6 - The settings switch

Settings > Screens > Tables gains a "Calculated columns" switch (the `grid_menus` family of 0.15.1373, default ON like the other approved grid features). Off: grids do not offer calculated columns and saved views skip them; the definitions stay manageable in Settings > Registers. Display only; the read path computes them regardless and the switch never changes what a caller may read.

## Security notes

- **No injection surface.** A formula is a validated JSON tree with a fixed operator whitelist, compiled by the server's own SQL builder; field codes must match the register's own fields. No raw SQL, no free text, no cross-register reference exists to abuse.
- **No visibility leak.** Values are computed inside the caller's register read right and region scope; a field the caller may not read makes the column null for that caller (the ClickUp rule), and the definition UI warns when a formula references a visibility-restricted field.
- **No cross-record leak.** v1 has no aggregate, window or volatile functions (no sum over rows, no row lag, no today/now): a reader can never see another row, another region's data or a moving value through a calculated column.
- **No permission change.** Defining needs the existing register-fields manage right; reading needs the existing register read right. No grant, role, visibility or audit change.
- **Cost guard.** Depth and reference caps; the compute joins the existing read query (the same budget as the b1 sort and the b3 totals), so no new endpoint and no new scan shape.

## Inventory (apply / skip)

- Register lists, built-in and custom (the shared Register grid): APPLY (d2).
- The record drawer: SKIP in v1 (the drawer renders typed fields; showing calculated values there is a later batch).
- Site Master grid, dashboard, pivot, chart, calendar, timeline layouts: SKIP in v1.
- Tasks and every non-register list: SKIP.

## Rollout

- **d1 (API):** the `register_calc_fields` table (additive; code per register, labels, formula tree, order, active), definition CRUD inside the register-definition endpoints, the read-side compute with the access rule, sort and totals support, the contract (definition payload, `calc` map, `c:code` in saved-view columns/sort/rules), api tests.
- **d2 (web):** the Calculated columns section of Settings > Registers with the EN/AR formula builder; the grid column (menu, condFormat, totals, export, copy; paste/fill skip); vitest + Playwright EN/AR.
- **d3 (web/settings):** the Tables switch, the saved-view skip when off, docs polish.

Each batch is its own draft PR, stacked; migration and contract numbers checked free across all remote tips at push; each PR marks its spec rows built.

## Tests

- d1: compute correctness (including division-by-zero and empty-input nulls, `days_between` direction), the access-rule null, definition validation (unknown field, wrong field type, self-reference, depth/reference caps), sort and totals over a calculated column, `register_fields` untouched.
- d2: builder EN/AR (RTL), grid render with the number format, condFormat and totals over the column, copy carries it and paste skips it, a read-only user sees values but never an editor.
- d3: the switch off removes the columns from menus and views without breaking saved views that referenced them.

## Status

- 2026-12-01: spec written. The build follows in the stacked batches d1-d3 above.
