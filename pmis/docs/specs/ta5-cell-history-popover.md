# TA-5: cell history popover in tables (2026-12-01)

Source: user decision of 29 Nov 2026, round 3, decision 37 of 40: on a table cell a small popover shows the change history of that value (who, when, old and new value), from the existing History.

## What it does
- A small history button on a table cell (visible on hover and keyboard focus, always present on touch) opens the same popover the record form already uses beside a field: the list of past values newest first, each with old value, new value, person, date and time, device and source chip.
- Data comes from the existing `GET /logs/field-history` (`useFieldHistory`). No new endpoint, no new table, no migration.
- The popover is the existing `FieldHistory` component, split so the body can be opened from a table cell. The form keeps its own button and its Restore action. The table popover never offers Restore: a table is for reading, restoring stays in the form.

## Which cells
- A column opts in with an entity mapping: the entity type and the field code (register list: `register_record` and the field code; task list: `task` and the field). A column with no mapping shows no button (built-in computed columns, counts, links).
- One mapping per table kind, added where the table already builds its columns. Tables that use `TableKit` and the standard table get it through one prop; wide tables use the same prop.

## Who sees it
- Exactly the rule of the existing field history button: `useCanReadAudit()` (the view_audit grant, as on the record form). No new right, no widening, no change to what the audit endpoint returns. Someone without the grant sees no button and no popover.
- The endpoint's own checks (row and field visibility) stay as they are. The popover never shows more than the record form's popover shows for the same person and record.

## Excluded
- Restore from a table, editing in the popover, history across several fields, export of history.
- Cells of tables whose rows have no entity id.
- Any change to what is logged.

## Tests
- Web: the button appears only with the audit grant and only on mapped columns; opening shows old and new values; no Restore in the table popover; the form popover keeps its Restore.
- Keyboard: the button is reachable and opens with Enter; focus returns to it on close.
- Existing history tests stay green.

## Rollout
Additive and web only. Table by table, behind no flag: a table without a mapping is unchanged.
