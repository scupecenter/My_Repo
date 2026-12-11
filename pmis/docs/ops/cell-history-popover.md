# Cell history popover (R3-37)

In the register tables (every register that uses the Register screen) and in the plan and actual date cells of the Task grid, each cell can show the small history button that already exists in the record form (`FieldHistory`). It opens a popover with who changed the value, when, from what to what, and from which device.

- Off by default. Switch it on in Settings > Screens > Interface > "On this device" > "Cell history in tables" (`cell_history`).
- It reuses `FieldHistory` and the existing `/audit-log/field-history` read. Nothing new is stored. The button shows only to people who already may read the audit log (the existing `view_audit` check); no right is changed or widened.
- No restore button in the table: restoring stays in the record form.
- Not covered, and why: the Sites wide table, Daily Plan, Archive, the log tables and the shared small tables show values that have no field-level audit entity of the kind the history read serves (`/audit-log/field-history` is keyed by entity type, entity id and field). The Daily Plan already marks a manual override with its own tooltip. If those screens get field-level audit entities, they join through the same switch.
