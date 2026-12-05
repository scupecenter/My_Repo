# Keyboard entry and paste in the Site Master grid (R2-14)

Click a cell (shift-click for a rectangle), then:
- Arrow keys move the selection (shift extends it). Enter or F2 edits the cell.
- Ctrl+C (Cmd+C) copies the selected cells as tab and line-break text, which Excel and Sheets read.
- Ctrl+V pastes cells copied from Excel or Sheets. The block starts at the top-left selected cell. One value pasted over a larger selection fills the whole selection.
- Ctrl+D fills the top row of the selection down.

Every pasted or filled cell is saved like a typed edit, one task save per cell, and the server checks the value as before. Read-only cells are skipped, a value equal to the current one is not saved, and one paste is capped at 500 cells. A line under the grid says how many cells were saved and how many were skipped. No new right: a person can paste only where they can already edit by hand.

Settings: Settings > Interface > Grid keyboard and paste (section `grid_keyboard` of `ui.features`, on by default). Off: the grid keeps mouse selection and typed edits only.

Not covered, on purpose: the other list screens (register lists, task grid, Daily Plan, wide sites table) have no cell selection. They edit one cell at a time inline, so there is no range to copy, paste or fill.
