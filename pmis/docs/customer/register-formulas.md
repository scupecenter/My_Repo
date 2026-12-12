# Register formulas — editable computed columns (C3-7)

A computed column is a column whose value comes from a formula, not from typing. You never type into a computed cell: a direct write is refused, and the formula is shown in the column header (the `ƒx` badge), in the columns table, and in the cell itself.

## Defining a formula (Settings > Registers > Columns, System Admin only)

- Pick type **computed**, then either two columns and an operator (sum, difference, product, ratio, days between two dates) or an expression (`(price*qty)-discount`, with `min`, `max` and `round`).
- The formula language is closed and safe: no free code execution, at most 40 nodes and depth 6. A computed column may only read plain number or date columns — never another computed column, so cycles are impossible by construction.
- **Test before saving:** type sample values for the columns the formula reads and press Test. A missing value or a division by zero gives no result, not an error.
- A formula may carry an optional **metric key** (for example `pmo.risk.exposure`) that links it to the metrics dictionary when that arrives; measures are not duplicated here.
- Editing a computed column loads its existing formula into the dialog, so it can be changed. Every formula change is audited with the before and after formula.

## Switching formulas on (Settings > Registers)

Formulas are off for every register by default. An admin turns them on per register, with a reason (audited, version-checked). While off, no computed column can be created on that register.

## Recomputing

- Every stored value is recomputed automatically on each write of its record (stored values, not computed on read).
- **Recompute** in the columns page re-evaluates every record of the register at once (up to 5,000 records) and records it as one bulk operation with one bulk action id: how many records were recomputed, unchanged, or rejected. A record that fails is counted as rejected and the rest still land.
- Computed columns are numeric and appear in grid totals like any number column.

## Rules

- A direct write of a computed column is refused with 422.
- A formula that names an unknown column, or a computed column as a source, is refused with 422.
- Formula values are rounded to 4 decimals.

## One formula engine (package I, 2026-12-12)

Register computed columns and report calculated fields are one language at
two widths. The register surface is the numeric subset (`+ - * /`,
parentheses, `min`/`max`/`round`, 40 nodes, depth 6); the report surface
adds text, date and condition functions and writes `[column_code]`
references. Shared semantics: a missing or non-numeric operand gives an
empty value, division by zero gives an empty value, and rounding is the
same on both surfaces. A formula can be carried between the surfaces with
`toReportFormulaText` / `parseReportFormulaSubset`; report-only widenings
are refused on the register surface, never silently accepted. Handoff:
package E (#3993) consumes this subset definition instead of a second
numeric grammar.
