# Paste creates new rows (C3-5)

A paste in a register grid starts at the cell you last clicked (the first cell until then). Before anything is written, a preview shows:

- how many loaded cells the paste updates,
- how many new rows it creates,
- every row it refuses, with its reason.

Confirm writes; cancel writes nothing.

## Settings (Settings > Screens > Display)

- **Create rows by pasting** — off by default. While off, the rows past the loaded rows are refused with a reason, never created.
- **Paste-create: the most rows one paste may create** — 1 to 500, default 500.

## Rules

- A block of more than 5,000 cells is refused whole; paste a smaller block.
- A pasted value is read by field type: numbers understand Arabic-Indic digits and a trailing `%` (12% reads as 0.12); dates are ISO (`YYYY-MM-DD`) only; list values match the value or the English/Arabic label; an empty cell changes nothing.
- A read-only (computed), locked or unsupported cell is skipped with a reason. A created row takes the column defaults first; a required field still empty refuses that row.
- A created row takes the site of the row the paste started on.
- Every created row goes through the same create checks as a hand-made row (create right, entry holder, field rules); a row you may not create is refused and the rest still land.
- One paste carries one bulk action id and is recorded as one operation, so the audit shows the whole paste as a unit.
- Undo of a paste restores the updated cells to their before values and voids the created records. It never deletes them.
