# DAY1-50 protected columns, phase 1: the dependency report in the delete dialog

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

## The ask
Before an admin deletes or deactivates a register column, the delete dialog shows what depends on the column,
so the decision is taken with the dependents in view. The report informs; it does not block.

## Design
- One new key `dependencies` on the answer of `admin_reg_field_impact` (patched in place; the existing grants
  stand, no table, no grant, no role, no row-level rule, no permission key):
  - `computed_columns`: the columns of the same register whose stored formula names the column
    (`register_fields.options -> 'formula'`, matched as the quoted code).
  - `derive_rules`: the keys of the `derive.rules` rules that read the column - as the `link_field` of the
    target register, or as the named `source` value of the source register.
  - `link_triggers`: the triggers of the register watching the column, as `source_field -> target_field`.
  - `in_template`: whether the current register template carries the column.
- The delete dialog of Settings > Registers > Columns renders the report under the delete-mode line, before
  the reason is typed. Nothing is shown when nothing depends on the column and it is not in the template.
- Web mocks answer the new key; the dialog test overrides the impact answer to carry dependents.

## Later phases (not built here)
- The report as a standalone screen (per register, all columns at once).
- Coverage of more reference kinds (saved table displays, report definitions, workflow stage requirements).

## Tests
- Web: `RegisterColumnsDeleteDeps.test.tsx` (the report renders with the dependents named).
- API: CI (`register-columns.test.ts` needs a database).

## Done (verified 2026-12-09)

- migration 1876_column_delete_dependencies
- RegisterColumnsDeleteDeps.test.tsx
- register-columns.test.ts
