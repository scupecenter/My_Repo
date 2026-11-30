# Cell history popover (R3-37)

In the register tables (every register that uses the Register screen) each field cell can show the small history button that already exists in the record form (`FieldHistory`). It opens a popover with who changed the value, when, from what to what, and from which device.

- Off by default. Switch it on in Settings > Screens > Interface > "On this device" > "Cell history in tables" (`cell_history`).
- It reuses `FieldHistory` and the existing `/audit-log/field-history` read. Nothing new is stored. The button shows only to people who already may read the audit log (the existing `view_audit` check); no right is changed or widened.
- No restore button in the table: restoring stays in the record form, through its normal checks.
- Not in this PR: tables that do not show register field values (Sites wide table, Task grid, Archive, logs). They have no per-cell audit entity of the register kind.
