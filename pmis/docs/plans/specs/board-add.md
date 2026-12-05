# Spec: add card in every board column

- ui.features section `board_add` { enabled }.
- `BoardGrid` gets optional `onAdd`, `canAdd`, `addLabel` (one button per cell); `RegisterBoard` passes the column value; the page opens the new-record form through the existing duplicate-source preset (a record with no id), so no new create path.
- No "copied from" comment is written for a preset (only for a real copy).
- Test: the board test clicks Add card and meets the form.
