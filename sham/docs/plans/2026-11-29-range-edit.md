# N-054: range copy, paste and fill-down on the Site Master grid

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Built on the Display options framework (W8 item 4, item 9): one more option, `rangeedit`, next to `groupbar`.

## What the user sees
- Select a range of cells (click, then shift-click). Ctrl+C copies it as tab and line separated text, so it pastes into Excel or Google Sheets.
- Ctrl+V pastes text from Excel or Sheets. A block starts at the top left cell of the selection. One value pasted on a range fills the whole range.
- "Fill down" (button in the selection footer, or Ctrl+D) copies the top cell of each selected column into the cells below it.
- Every pasted or filled cell goes through the same one-cell save as typing in the cell: its validation, version check, audit and permission apply. A cell the person cannot edit is skipped, never written; the footer says how many cells were saved and how many were skipped.
- Arabic RTL and English. The button has a tooltip and an aria-label.

## Settings
- Organization default: Settings > Screens > Tables > "Spreadsheet editing" (setting `table.display`, key `rangeedit`, audited with a reason and a version, default on).
- Personal choice, per screen: Layout panel > Display > "Spreadsheet editing", shown on the Site Master grid. Saved views keep it.

## Data and API
- Migration 0832 (mirror `db/sql/832_range_edit_display.sql`): changes `table_display_seed()` and `admin_set_table_display` in place. No table, no new route, no permission change. The key is optional in a PUT, so an older client keeps working.
- Contract 0.15.832: `TableDisplay.rangeedit` (optional boolean).

## Tests
- Customer docs: `docs/customer/range-edit.md`.
- Web: `rangeClip.test.ts`, range cases in `SiteMasterGrid.test.tsx`. API: `w8-table-display.test.ts`. Playwright: `e2e/range-edit.spec.ts` (EN and AR).
