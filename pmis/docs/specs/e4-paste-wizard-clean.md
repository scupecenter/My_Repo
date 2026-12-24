# E4 - Table paste, fill down and range copy

Contract 0.15.99983, migration 99983 (mirror `db/sql/99983_paste_cap_display.sql`). Rebuilt from #1993 on the
merged table engine (#4285); #1993 itself stays open and nothing is closed by this carrier.

When you paste cells into the wide table, or fill down over a range, the values go through the one
cell-cleaning source, are previewed cell by cell with the reason for every cell that cannot be written, and
only the accepted, changed cells are saved - one at a time through the screen's existing one-cell edit, so
its rights, locks, version check and audit apply. A refusal stops the batch and names the cell.

## Cleaning rules applied on paste and fill down

- **Arabic-Indic digits** are converted to ASCII digits; thousands commas are dropped in numbers.
- **Dates** in common writings (day first, `12 Mar 2026`, Arabic digits) parse to ISO dates.
- **Yes / no values** are normalized (نعم / لا and their English forms) to the boolean the field expects.
- **List fields**: a label variant (case, accents, punctuation, spacing) that names exactly one value is
  taken; a value that matches nothing shows the nearest values in the preview and is never written.
- Cleaning runs **per cell, against that column's editor**, and register tables add the field's own register
  rules (the same `validateRecord` the form applies); the server repeats every rule on save.

## Settings

- `rangeedit` (Display): turns range copy, paste and fill down off.
- `pastemax` (Settings > Display organization default, migration 99983): the most cells one paste or fill
  down may write, default 500, range 10 to 5000. Over the cap the preview refuses and nothing is written.
  Optional in a PUT (an older client keeps working); not a personal or saved-view choice.

## Shared module

- One source: `apps/api/src/templates/cell-clean.ts`; the web copy `apps/web/src/lib/cellClean.ts` is
  byte-identical and `tools/checks/check-cell-clean.sh` in CI fails when they differ. The two apps are
  separate packages, so the copy is checked, not imported. No second table engine is introduced.
