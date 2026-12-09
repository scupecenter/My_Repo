# Grid Excel features: sort, column filters, totals, number format, formatting scales

Goal (2026-12-01): bring Excel's table/rule features into the system tables, close to Excel's feel, without clutter or
complexity. From the read-only survey of the same day, selected for build (the ones that cause no problems for the
system), in this order: (1) server-side multi-column sort on register grids, (2) a per-column value-checklist filter in the same
header menu, (3) an opt-in totals row + (8) the existing number format applied to grid numeric cells, then (5) color scales and data
bars in conditional formatting. Range copy/paste on registers (4) follows once the read-side
chain is delivered (S5 below, batches c1-c3). **Not in scope**: calculated columns (deferred), row grouping (deferred). Nothing
in S1-S4 changes permissions, visibility or stored data: every piece is read-side and advisory, computed server-side inside the
read scope the caller already has. S5's paste and fill-down write only through the register's existing one-cell edit, with its
validation, audit and edit right, so they add no permission either.

## Principles

- **No new read right, no permission change.** The sort key, the checklist values and the totals all come from the same rows the
  register list may already show the caller (register read right + region scope, `app_region_read`). A column the caller cannot read
  is not sortable, not filterable, not totaled.
- **Server-side, before pagination.** The list pages at 100 rows; sorting, distinct values or totals over the loaded page alone would
  lie, so all three run in SQL over the permitted + filtered set.
- **Reuse.** The header menu of the Site Master grid (N-083, `lib/multiSort.ts`), the conditional-formatting engine
  (`lib/condFormat.ts`, 2026-11-28), the existing advanced filter the checklist selection maps onto, the existing
  `dash_number_format` setting, the Layout panel sections.
- **Settings for everything.** One `ui.features` section `grid_menus` {`sort`, `filter`, `totals`} (migration 1373, in-place
  seed/validate patch like 1371/1372), switched in Settings > Screens > Tables, **default ON**: a menu that only appears on hover and
  changes nothing until used is not an automatic behavior. An off switch removes the menu (and the totals option) and the web never
  calls the endpoint.
- **EN/AR**, RTL included; every icon button has tip + aria-label; per-device choices stay in the Layout panel (this browser), global
  switches in Settings with reason + If-Match + audit like every interface setting.

## S1 - Multi-column sort on register grids

- `GET /registers/:key/records` gains `sort`: a comma list of `<col>.<dir>` (`asc`/`desc`), max 4 keys, applied before pagination;
  final tie-break `created_at DESC, id DESC` (the current fixed order stays the default when no `sort` is sent).
- Whitelist: the register's own field codes of type `number`, `date`, `text`, `list`, plus `site_code`, `state`, `record_type`,
  `created_at`, `updated_at`. Anything else (unknown code, bad direction, a field the caller cannot read) -> 422 `validation_failed`.
- Blank cells sort last in both directions (numbers/dates); text sorts by the caller's language (ICU collation like the Site Master
  menu's `localeCompare`), numbers and dates by value.
- Web: the register grid header gains the N-083 menu (`lib/multiSort`): plain click replaces the key list, "then by" appends or
  flips, max 4; the header shows the direction arrows and the order numbers like Site Master.

## S2 - Column value checklist (Excel AutoFilter)

- `GET /registers/:key/columns/:col/values` with the list's own filters: the distinct values of one column **within the permitted +
  filtered rows**, top 50 by count with their counts, plus a `more` flag. Same whitelist as S1. 422 on anything else.
- Choosing values maps onto the existing advanced filter (`adv`, equality set), so no new filter param and the active-filter chips,
  saved views and undo keep working unchanged.
- Web: the same header menu: sort on top, a search box and the value checklist below (the Site Master checklist layout); fetching on
  menu open only, never polled.

## S3 - Totals row + grid number format

- `GET /registers/:key/records/totals?cols=a,b,c` with the list's own filters: per numeric column `{ count, sum, avg }` over the
  permitted + filtered rows; the whitelist is the register's `number` fields. 422 otherwise.
- Web: one opt-in footer row on the register grid, per-device Display option in the Layout panel ("Totals row", default off per
  device); availability gated by `grid_menus.totals`. The first cell carries the filtered row count (the number TableCount already
  shows); non-numeric columns stay blank.
- Item 8 of the survey rides along: grid numeric cells and the totals format with the existing `dash_number_format` setting
  (grouping, Arabic digits) - one existing switch applied wider, no new setting.

## S4 - Color scales and data bars (conditional formatting)

- `lib/condFormat.ts` gains two rule kinds beside the discrete ops: `scale` (a two-tone gradient across the column's value range) and
  `databar` (an in-cell bar with a chosen tone). Per-person rules in the Layout panel Formatting section, saved with views, display
  only, `MAX_RULES` unchanged. No migration and no permission change; one additive contract widening (0.15.1653): the saved-view rules enum whitelists the ops and the server validates it, so "saved with views" required the two new kinds there, plus the optional `tone2` of a scale rule. (Written as "no contract change" first; corrected when the whitelist surfaced in b4.)

## S5 - Range copy, paste and fill-down on register grids (XL-4)

Planned after the read-side chain. Brings the spreadsheet editing of N-054 (`lib/rangeClip`, the selection footer)
to the register grid, on the register save path.

- **Reuse, on the register save path.** The selection model, the clipboard text shape (tab and line separated) and the selection
  footer come from N-054. A written cell goes through the register's own one-cell save (`useUpdateRecord`): its per-field
  validation, version check, audit and edit right apply to every pasted or filled cell exactly as to a typed one.
- **Copy is read-side.** Click, then shift-click, selects a rectangular range of the loaded rows; Ctrl+C or the footer Copy puts
  it on the clipboard as tab/line text, the values as displayed (the grid number format of b3), so it lands in Excel or Sheets.
  The selection lives on the loaded page only: the list pages at 100, server-sorted, so there are no cross-page ranges.
- **Paste writes through the one-cell save.** Ctrl+V starts a block at the top-left cell of the selection; one value pasted on a
  multi-cell range fills the range. A cell the person cannot edit - no edit right on the record or the field, a locked row or
  column (0.15.22, a System Admin excepted), a computed field, a non-field column (site, state, record_type, the dates) - is
  skipped, never written; the footer says how many cells saved and how many skipped. Numbers, dates and list values parse from
  the displayed format and from the raw form; a value that fails validation is skipped and counted.
- **Fill down.** Ctrl+D or the footer button copies the top cell of each selected column into the cells below it, same save
  path, same skip rules.
- **Settings: the existing switch, no new one.** The `table.display` key `rangeedit` (the org default in Settings > Screens >
  Tables, audited with a reason and a version, default on since 0832) already names exactly this behavior and its seed is
  global, so the registers inherit it; the personal Layout panel > Display "Spreadsheet editing" option (per screen, saved with
  the views) shows on the register grids too. No migration, no contract change, no new permission: every write is an update the
  caller could already make cell by cell.
- **EN/AR**, RTL included; the footer buttons have tips and aria-labels.

## Rollout

- Every register grid gets S1-S3 at once: they all render through `pages/Register.tsx` (built-in and custom registers, and the pages
  that embed a register, like the Companies list). The switches are global (per system), the totals row per device.
- The Site Master grid keeps its client-side sort/checklist (N-083/N-054); unifying it onto these server endpoints is a later
  cleanup, explicitly out of scope. Other tables (tasks, users, logs) are unchanged.

## Batches

- **b1** (S1): migration 1373 (`ui.features` section `grid_menus`, in-place patch), the `sort` param, contract 0.15.1373, the header
  sort menu. API tests (order, nulls last, whitelist 422, tie-break) + web vitest + Playwright EN/AR.
- **b2** (S2): the values endpoint + checklist in the menu, contract 0.15.1374. Scope test: a region-limited user sees only values of
  rows they may read.
- **b3** (S3 + item 8): the totals endpoint + footer row + number-format application, contract 0.15.1652.
- **b4** (S4): scale + databar rule kinds in `condFormat`; the saved-view rules enum widened for them (contract 0.15.1653, additive, no migration).
- **c1** (S5): the range selection and the copy of a register grid (read-side), the Display option on register screens (the
  0832 org switch reused; no migration, no contract change). Web vitest + Playwright EN/AR.
- **c2** (S5): paste through the register one-cell save: the block, the single-value fill, the displayed-format parsing, the
  skip rules and the saved/skipped footer. Customer doc. Web vitest + Playwright EN/AR (a read-only user pastes nothing).
- **c3** (S5): fill down (Ctrl+D / footer button), same save path. Web vitest + Playwright EN/AR.

Each batch (b and c alike): HANDOVER row, relations-map entry when the schema changes, plan doc, changelog fragment, vitest +
Playwright EN/AR; README bullet with b1 and c1, the customer doc with b3 and c2.
- 2026-12-01: XL-4 (range copy, paste and fill-down on registers) planned after the read-side chain; S5 planned with the batch breakdown c1-c3 above, the build follows as small stacked drafts on the grid chain. Read-side c1 first; every pasted or filled cell of c2/c3 writes through the register's existing one-cell save, so no permission, migration or contract change.

## Status

- 2026-12-01: batch 1 (the multi-column sort) delivered - server `sort` on `GET /registers/{register_key}/records` (whitelisted columns, blanks last, offset cursor), the header menu of every register list, the `grid_menus` switches in Settings > Screens > Tables (migration 1650, contract 0.15.1650). Batches 2 to 4 open. Re-landed as draft #1695 (migration 1650 renumbered from 1373).
- 2026-12-01: batch 2 (the value checklist) delivered - `GET /registers/{register_key}/columns/{col}/values` (top 50 by count inside the current filters and the read scope, the blanks as null, `more` flag) and the checklist in the header menu of every register list (search box, counts, blanks row; Apply writes an `in`/`empty` or-subgroup into the filter tree in the URL); the `grid_menus.filter` switch is live. Batches 3 to 4 open. Re-landed as draft #1695.
- 2026-12-01: batch 3 (the totals row + the number format) delivered - `GET /registers/{register_key}/records/totals` (per column `{count, sum, avg}` over the permitted + filtered rows, up to 20 columns, 422 `/cols`) and the opt-in footer of every register list (Layout panel > Display, per device, off by default; first cell = filtered row count, sum per visible numeric column, count/sum/avg in the tooltip); grid number cells render with `fmtNum` (dash_number_format); the `grid_menus.totals` switch is live. The customer doc `docs/customer/register-grid-totals.md` is in. Also fixed: the Layout panel popover now scrolls (`max-h-[85vh] overflow-y-auto`) - on the register page its twelve view options pushed the lower Display options below the viewport. Batch 4 open. Re-landed as draft #1695.
- 2026-12-01: batch 4 (the color scales and data bars) delivered - `scale` and `databar` rule kinds in the conditional formatting of every register list (Layout panel > Formatting, personal, saved with the views, display only; a matching discrete rule wins over the gradient). Contract 0.15.1653 (additive widening of the saved-view rules enum + `tone2`; no migration, no permission change). The grid Excel spec is complete. Re-landed as draft #1695.
- 2026-12-01: batch c1 (the range selection and copy) delivered - click/shift-click selects a rectangle of the loaded page of every register list; Ctrl+C or the footer Copy writes it as tab/line text with the displayed values (the b3 number format included); the 0832 `rangeedit` Display option governs the registers (no migration, no contract change). Batches c2 (paste) and c3 (fill down) open. Range copy (lib/rangeClip) is already on main; the remaining c1 deltas re-landed as draft #1699.
- 2026-12-01: batch c2 (the paste) delivered - Ctrl+V writes through the register one-cell save (one save per record); block from the top left cell, one value fills the range; displayed-format parsing (grouped and Arabic-Indic numbers, ISO dates, list value or label, free text of an option-less or other-accepting list); uneditable or unparseable cells skipped and counted in the footer; a read-only user pastes nothing. Customer doc `docs/customer/register-range-paste.md`. Batch c3 (fill down) open. Re-landed as draft #1699.
- 2026-12-01: batch c3 (fill down) delivered, closing batch c - Ctrl+D or the footer Fill down button copies each column's top selected cell into the rows below through the same one-cell save; uneditable or empty cells skipped and counted in the footer; a read-only user fills nothing. XL-4 (range copy, paste, fill down on registers) complete. Re-landed as draft #1700.
