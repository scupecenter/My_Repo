# N-054 rollout: range copy, paste from Excel and fill-down on every editable grid

N-054 asks for spreadsheet behaviour - copy a range, paste a range from Excel, fill down - on the grids of the app. The behaviour
exists on the Site Master grid (#798, merged: `SiteMasterGrid`, `lib/rangeClip`, the Display option `rangeedit`, migration 0832) and is
in draft for the shared WideTable (#1013, not this PR). This PR finishes the rollout (decRC-1: every similar place, no partial
rollout) on the editable grids that share neither component: the **site task grid** (`TaskGrid`, the site page) and the **register
record grid** (`RegisterGrid`, every register page).

## Mechanism (reused, nothing new)

- `lib/rangeClip` (`toTsv` / `parseTsv`): the clipboard format of Excel and Google Sheets (tab between cells, a line per row,
  quotes around values with tabs or line breaks). One value pasted on a range fills the whole range (fill-down); a block goes from
  the top-left cell of the range.
- The Display option `rangeedit` (Settings > Screens > Tables organization default, per screen in the Layout panel, kept by saved
  views) gates the behaviour per screen, exactly as on the Site Master grid. No new setting, no migration, no contract change.
- **Every pasted cell goes through the grid's existing one-cell save with its validation**, as if typed into the inline editor. A
  cell that is not editable (locked, read-only, a stage row, a wrong state, a derived or computed column) is skipped and counted,
  never written; a note shows written/skipped counts (the Site Master grid pattern).

## TaskGrid (site task grid)

- Range select with the existing keyboard model: the active cell extends to a rectangle with Shift+Arrow / Shift+Click; the current
  single-cell behaviour is unchanged without Shift.
- Copy: the ISO dates of the rectangle's date cells (empty for a stage row or a non-date cell).
- Paste/fill-down: text parsed by `parseTsv`; each target cell must be a date cell of an `entry`/`open` task (the same rule as the
  inline editor) and the value must be `yyyy-mm-dd` or empty (clears) - anything else is skipped and counted. Each write is the same
  `patch.mutate` the inline commit uses; server errors surface through the same toast.

## RegisterGrid (register record grid)

- The grid is presentational: the parent (`Register.tsx`) owns editing. New optional props: `rangeEdit?: boolean`,
  `cellText?: (id, col, row) => string`, `onPasteCell?: (id, col, text, row) => void`. Without them the grid behaves as today.
- `Register.tsx` wires them: `cellText` is the shown text of the cell; `onPasteCell` accepts only the columns the inline editor
  accepts (the `canEdit` rule: inline type, not read-only, not locked, record editable) and writes through the same save mutation the
  `GridCellEditor` uses (per record, with its field validation; a value the field rejects is skipped and counted).
- Range select: pointer drag over cells plus Shift+Click, mirroring the Site Master grid; copy/paste handlers on the grid container.

## Surveyed and deliberately not in this PR

- **SiteMasterGrid**: done (#798). **WideTable** (sites wide table, register wide views): #1013 (another owner) - not duplicated here.
- **SitesBulkEdit**: the bulk dialog edits one field across the picked rows - already a fill operation; not a grid.
- **RegisterRiskMatrix, P4cPanels, drawers and forms**: single-record editors and selects, not cell ranges.
- Read-only tables (lists without cell editing): copy is the browser's own selection; nothing to paste.

## i18n, tests

- i18n EN/AR: reuse the Site Master grid keys where the text is the same (`tstd.display_rangeedit` already exists); new keys only for
  the written/skipped note if the existing one is grid-specific.
- vitest per grid (range select, copy TSV, paste block, fill-down, skip-and-count of locked cells), plus the existing rangeClip unit
  tests unchanged; e2e EN/AR on the site task grid and one register grid (login pm, locale via localStorage pmis.locale).
