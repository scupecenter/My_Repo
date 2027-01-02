# Peek panel and row keyboard set (N-071)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

- On a focused grid row: Enter opens, X toggles its select box, E presses its edit control, Space toggles a peek card. J and K move as before. N presses the grid's add control.
- Hovering a row for 0.7 s shows the same peek card (up to 8 non-empty cells). Escape or moving away hides it.
- Only controls the row already carries are used, so permissions do not change: a row without a select box or edit control ignores X or E.
- Grids mark an edit control with `data-row-edit` (or a test id ending in `-edit`) and the add control with `data-row-new` (or `-new` / `-add`).
- No setting: the keys follow the existing J/K behaviour, which is also always on.
- Tests: `components/RowKeys.test.tsx`.

**Switch:** Settings > Screens > Interface > "On this device" > "Row keys and row peek" (`peek_keys`, on by default, per browser). Off turns off Enter, X, E, N, Space and the peek card; J and K keep working.

**N-112 (slash focus):** "/" moves the focus to the search box of the screen's list (the first visible `input[data-table-search]`, the one `TableToolbar` draws) and selects its text. It is ignored while typing in a field, with Ctrl/Alt/Meta, and when the `peek_keys` switch is off. Next and previous row stay J / K (every `.gx-row` grid, already on main) and Arrow Up / Down (switch `table_options`); no further row key was added because none is missing there. Listed in the shortcuts help. Tests: `components/RowKeys.test.tsx`.
