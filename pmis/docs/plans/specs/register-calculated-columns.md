# Calculated columns on registers (XL-6): extending the existing computed columns

A calculated column computes a value per record from the same record's other fields: budget remaining, unit price times quantity, days between two dates. **The mechanism exists** (migrations 0095 and 0954, contract 0.15.95/0.15.954): the `computed` field type, a validated formula (the two-column form `{op: sum|diff|product|ratio|days_between, a, b}` or the expression tree `{expr: add|sub|mul|div|min|max|round}`), full admin CRUD in the register-columns endpoints, a web formula builder (`components/ColumnDialog.tsx`), and values maintained by the `reg_computed_apply` trigger and stored with the record. This spec extends that mechanism; it builds no parallel one.

## Principles

- **Reuse, no parallel mechanism** (standing instruction). Every gap below is closed inside the existing computed-column mechanism: same table (`register_fields`), same formula functions, same builder.
- **Read-only and record-local.** A computed column is `derived` (filled by the system, never typed): the one-cell save, the batch edit, the range paste/fill and the import never write it.
- **Settings for everything (standing owner instruction).** The definition surface stays Settings > Registers; no new right anywhere.

## Benchmark (2026-12-01, for the delta decisions)

- **monday.com — Formula Column** (support.monday.com): schema-level read-only column, explicit builder, plan-gated.
- **ClickUp — Formula Fields** (help.clickup.com): a reader without access to every used field sees no result; volatile (TODAY()) formulas cannot be sorted, filtered or grouped.
- **Jira — formula fields** (support.atlassian.com): native; arithmetic over number fields plus date differences; usable in list, board and search.
- **Linear — no custom fields by design**: the counterpoint; the register here is a data grid, so the Monday/ClickUp/Jira direction fits.

What the existing mechanism already matches: the operator set (Jira's arithmetic + days_between), the builder (monday.com's explicit builder), no volatile functions (ClickUp's sort/filter caveat does not apply - the values are deterministic over the record). What it does not: the items below.

## The gaps and the batches

### e1 - Recompute when the formula changes (API)

Today the trigger computes a computed column when a row is written. Two holes: a row written before the column existed keeps an empty value, and a row keeps the OLD value when the formula is edited. Batch e1 adds `reg_computed_recalc(register_key, code)`: recompute one computed column over every current row of the register with the same evaluator the trigger uses (null-safe, division-by-zero null, rounding like 0954). The create and the formula-changing patch of a computed column call it in the same transaction, so a definition is never live with stale values. Additive migration; the patch response gains `recomputed: <count>` (additive contract). Api tests: add a column over existing rows, edit a formula, and an untouched row keeps its other data.

### e2 - The grid features on computed columns (API, stacked on the grid chain)

Computed columns store as `number`, so the 0.15.1373 sort, the 0.15.1374 AutoFilter checklist and the 0.15.1376 totals already accept them through the number whitelist. This batch proves and wires that: api tests for sort, checklist (distinct computed values within the permitted + filtered scope) and totals over a computed column; number-range filtering verified through the same number path; anything found missing is wired through the existing number branch, never a new one. No contract change expected; if one turns out needed it is additive and noted here when the batch lands.

### e3 - Built-in registers take computed columns (web + api)

The code audit of the build found the path ALREADY open: the columns screen's own picker (Settings > Registers > Columns) lists every register and log, built-in or custom, the endpoints and the db functions are register-agnostic (the api suite adds computed columns to GECOL, a built-in), no db guard blocks non-custom registers, and the dialog already locks the seeded (`is_system`) fields of a built-in register to the names, the section and the visibility. Batch e3 therefore adds no mechanism: it pins the path with web coverage (a built-in register gains a computed column through the dialog, its seeded fields stay locked, the mock enforces the computed-needs-a-formula rule and answers the 0.15.1383 `recomputed` count) and documents the finding here. No new right: the existing fields-admin right (`fields` edit) governs it.

### e4 - Grid wiring sweep (web)

Verify the existing computed columns through the grid's own paths and wire what is missing: the column menu (hide/pin/width/order and saved views), the conditional formatting rules (0.15.590/0.15.1380, number rules), the export and the c1 range copy (displayed value; paste and fill-down already skip the column as derived), and the record drawer showing the computed value read-only. Vitest + Playwright EN/AR for each wired path.

### e5 - Visibility audit (report only, NO behavior change)

The computed value is part of the record's data: anyone who may read the record sees it, even when a source field's visibility is restricted for them (ClickUp's rule - no result without access to every source field - is NOT implemented). This batch is an audit only: which registers mix visibility-restricted source fields with computed columns, what a restricted reader can derive from the value, and the options (null like ClickUp, hide the column, or document the current rule). Findings go to the owner channel; nothing changes without an explicit decision.

## Security notes

- The formula model keeps its existing server-side validation (`rcol_check_formula` / `rcol_check_expr`): a fixed operator whitelist, same-register number/date fields only, depth and node caps. No raw SQL, no free text, no cross-register reference.
- The recalc function touches only the register's own rows' computed key and runs with the same definer rights as the existing trigger; no grant, role, permission or audit change.
- e3 reuses the existing fields-admin right; the read-only gate for seeded fields of built-in registers is widened for no one.
- e5 is the visibility question; it changes nothing itself (see above).

## Inventory (apply / skip)

- Register lists, built-in and custom (the shared Register grid): APPLY (e2, e4).
- Settings > Registers: APPLY (e3 for built-in registers; the custom-register path already exists).
- The record drawer: APPLY read-only display (e4).
- Site Master grid, dashboards, pivot/chart/calendar/timeline layouts, tasks: SKIP.

## Rollout

- e1 (API) and e3 (web + api) stack on this spec's PR; e2 stacks on the grid Excel chain (it touches the 0.15.1374 checklist code) and lands after it; e4 stacks on e2 or on the merged chain, whichever exists when it starts.
- Each batch is its own draft PR, stacked; migration and contract numbers checked free across all remote tips at push; each PR marks its spec rows built.

## Tests

- e1: recalc on create over existing rows; recalc on formula edit; untouched keys of a record's data preserved; division by zero and empty inputs null.
- e2: sort, checklist and totals over a computed column, each within the permitted + filtered scope; number-range filter; a restricted-region reader never sees out-of-scope values.
- e3: a built-in register gains a computed column through the screen; its seeded fields are read-only there; the fields-admin right is required; EN/AR.
- e4: each wired path covered EN/AR (RTL).

## Status

- 2026-12-01: spec written. First version assumed no mechanism existed; rewritten after the code audit found the 0095/0954 computed columns end-to-end (steer from main, 2026-12-01: reuse, no parallel mechanism). The build follows in the batches e1-e4; e5 reports only.
