# Grid view, phase 2 (C3-6)

The register grid now has every feature of the list view. Nothing here needs a new setting: range editing follows the same Display switch as before (`rangeedit`, Settings > Screens > Display).

## Selecting a range

- Click a cell to select it; Shift+click another cell to select the rectangle between them.
- Arrow keys move the focused cell; Shift+arrows extend the selection. In right-to-left, left and right move visually, as expected.
- The status bar under the grid shows how many rows are loaded and the selection: cells, how many hold numbers, and their sum. It covers the loaded rows only, and a screen reader announces the selection the same way.

## Copy, fill, cut

- **Ctrl+C** copies the selected rectangle as spreadsheet text (tabs between cells, one line per row).
- **Ctrl+D** fills the rectangle down from its top row. A number sequence (1, 3, …) or a date sequence continues down the column; anything else repeats the top value.
- **Ctrl+Enter** fills the whole rectangle with the anchor cell's value.
- **Ctrl+X** cuts the rectangle: it copies first, then clears the writable cells.
- **F2** edits the focused cell, **Enter** opens the record, **Escape** clears the selection.
- Every filled or cut cell goes through the same single-cell save as a hand edit, with its validation, version and audit row. A cell that cannot be written (read-only, locked, a computed column, or a required field cut to empty) is refused and counted in the status bar — never written.
- One fill or cut is one operation: it has one undo (restores the before values, never deletes) and is recorded as one bulk operation, so the audit shows it as a unit.

## Totals

- The totals row pins below the virtual grid (device switch `totals_row`, on by default). Each numeric column offers sum, average, count, minimum and maximum; your choice is kept on the device, per register and column. It totals the loaded rows only.

## Performance

- A register of 10,000 rows renders only the rows near the viewport, so the page stays fast; the row numbers stay right as you scroll.

## Small screens

- Below 640px wide the grid falls back to the list view, with a short note saying so. Range selection and the virtual grid need the width.
