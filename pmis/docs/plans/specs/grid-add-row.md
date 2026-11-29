# Spec: inline add row at the grid foot

- ui.features section `grid_add_row` { enabled }.
- `RegisterGrid` gets an optional `footer`; `GridAddRow` draws inputs with `FieldInput` for INLINE_TYPES and creates through `useCreateRecord`.
- Only where the register is not site scoped and has no record types (the create needs nothing else).
- Tests: API section, Settings page, grid add on meetings, no row on procurement.
