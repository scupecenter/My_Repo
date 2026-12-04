# Add row in the register grid

The Grid layout of a register that is not site scoped and has no record types (for example meetings, risks, project-wide change requests) has a row at the foot with an input for each simple field (text, number, date, list) and an Add button. Enter in a field also adds. The record is created through the normal create: the server decides who may create and which fields are required; a refusal is shown and the typed values stay. Registers that need a site or a record type use the New button (full form).

Switch: Settings > Interface > Add row in the grid (on by default). Migration 1107 adds the section `grid_add_row`.
