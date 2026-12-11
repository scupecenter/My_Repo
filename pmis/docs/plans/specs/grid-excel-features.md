# Grid / Excel features — the shared editing core (G3-1)

The four register-grid items (#1453 totals, #1467 range select + copy,
#1474 paste from Excel, #1477 fill down) are built on ONE shared core.
This file is the contract for that core. The list view (`Register.tsx`)
comes first; the grid view (`RegisterGrid.tsx`, virtualised rows) is a
second stage and is not built on the same pass.

## The one write core: `writeCells` (`apps/web/src/lib/writeCells.ts`)

Paste and fill-down share this kernel — the same guards, the same skip
reasons, the same audit link, the same undo. There is no second
implementation. `useWriteCells(key)` (`apps/web/src/lib/useWriteCells.ts`)
is the React hook over it; the paste/fill UI (selection, clipboard
handlers) lands in G3-3 on top of the hook.

- One PATCH per record carries all of that record's pasted fields, through
  the single-cell save path (`PATCH /registers/:key/records/:id`, If-Match
  = record version). No second save path, no bulk endpoint in phase 1.
- Guards, in order — a failed cell is skipped, never written, and the
  footer reports every skipped cell with its reason (م-3):
  frozen_baseline, workflow_state, no_edit_right, column_locked, computed,
  empty, type_not_pasteable, not_a_number, date_not_iso, not_in_list,
  version_conflict, save_failed, cancelled.
- Size limit (م-6): `grid_menus.paste_max_cells`, 5,000 cells by default,
  org-configurable. Over the limit the operation is refused before anything
  is written. Sequential PATCHes with progress + cancel.
- Confirmation (م-5): above 100 writable cells the operation asks first,
  showing the affected / skipped counts.
- Undo (م-5): one step, inverse PATCHes restoring the before-values by
  record id — never by row position, so it stays correct after a sort or a
  filter. Session only.

## The bulk id (م-4 / P3-3)

One `bulk_action_id` (uuid) per paste/fill operation travels in every one
of its PATCHes and lands in `audit_log.bulk_action_id` (migration 10010,
ADR 0006 item 3), so the operation reads back as one unit — including on
PMO registers (risk / benefits / contracts), where it feeds the audit
evidence packs.

VERIFIED (mandatory pre-build step): the `NULL::uuid` and `NULL::text` in
the registers update call are NOT bulk slots. `reg_save_record(p_key,
p_id, p_version, p_site uuid, p_record_type text, ...)` — the two NULLs
are the site id and the record type. The id therefore travels as the
transaction-local setting `app.bulk_action_id`, set by the API before the
save (and cleared when no id is sent); `reg_audit` reads the setting and
writes the column. No function signature changed.

## Guards that need a live object

- Frozen baseline (P3-2, decision 19: BLOCK, change via change control
  only): there is no separate frozen-baseline register object on main —
  plan baselines freeze plan dates only. An APPROVED record is the frozen
  baseline: its approved version stays in force, so a paste into it is
  blocked with reason `frozen_baseline`. When the PMO baseline object
  lands, this guard gains a second clause and nothing else changes.
- Workflow / gate state (P3-5): `in_review` / `in_approval` / `voided`
  records are not editable at all — `reg_save_record` refuses them too;
  the client pre-check only saves the wasted PATCH and names the reason.
- Computed / derived / formula fields (م-8) are never paste targets;
  the database refuses them as well (`field_read_only`).

## Paste conversion (`apps/web/src/lib/rangePaste.ts`, م-11)

- Numbers: Eastern Arabic digits (٠-٩), Arabic decimal (٫) and thousands
  (٬) separators, Western grouping, trailing `%` / `٪` as a fraction
  (12% is 0.12).
- Dates: ISO (`YYYY-MM-DD`) ONLY in phase 1 (decision 17). `DD/MM/YYYY`
  is ambiguous with `MM/DD/YYYY`, so a non-ISO date is rejected with
  reason `date_not_iso` instead of being guessed.
- Lists: the option value in Arabic or English (case-insensitive); a free
  list takes the text; anything else is `not_in_list`.
- Only the inline types paste (text, number, date, list). An empty pasted
  cell is skipped (`empty`) — it never clears a value.
- Fill-down copies the display text of the top cell and parses it back
  through the same conversion, so a value the grid shows always pastes
  back as itself.

## Settings (م-2, decision 13)

One home for grid keys: the new `grid_menus` section in `ui.features`
(migration 10010), the org default:
`{ totals: boolean (true), paste_max_cells: integer 100..100000 (5000) }`.
The per-device `totals_row` preference is untouched; there is no third
`Display` key. The single `rangeedit` key governs copy + paste + fill
(decision 18): paste/fill re-check the per-cell edit permission on every
cell, so a separate paste key adds configuration without adding safety.

## C3-2 — the fill family (migration 10400)

List view only; the virtualised grid view gets the same hook in C3-6.

- **Range selection** (`useRangeGrid`, `RangeSelectionBar`): a rectangle
  over the loaded page only. Shift+click / Shift+arrows extend; plain
  click still opens the record drawer. Escape clears. The bar shows the
  selection size, the write result (done + skipped, grouped by reason),
  and the touch alternatives to every keyboard shortcut.
- **Drag fill handle** on the selection's end cell (inline-end bottom
  corner, RTL-aware): drag down fills the dragged rows, drag right copies
  the anchor column into the dragged columns. A live preview shows the
  first values before the write.
- **Sequential fill** (`rangeFill`): the pattern comes from TWO anchors,
  never one — numbers (step), dates (day step, or a month step for the
  same day of consecutive months), weekdays (English + Arabic), list
  fields (cycle through the catalogue, wraps). One anchor only copies.
  `grid_menus.fill_pattern` ('series' | 'copy', default 'series').
- **Fill down** (Ctrl+D / bar): the top cell of each selected column,
  copied down through the same paste conversion.
- **Ctrl+Enter**: fills the range with the anchor cell's stored value
  (the raw value, not a text round-trip — a percent or a date must not
  be re-parsed). The anchor must be editable or the write refuses it.
- **Cut** (Ctrl+X / bar): copy the range as TSV, then clear it as one
  bulk operation with one undo. The clear value is explicit per type:
  text to empty (or null), number to null (or 0 only when the org chose
  it), date/list to null. A cut never fabricates a zero. The cleared
  range stays visibly marked until the next action or Escape.
  `grid_menus.clear_number` ('null' | 'zero', default 'null'),
  `grid_menus.clear_text` ('empty' | 'null', default 'empty').
- **Not written**: a cell that already holds the value is skipped as
  `unchanged` — no wasted PATCH, and the counts stay truthful.
- **Contract**: `openapi.yaml` + `schema.d.ts` carry `bulk_action_id`
  on the record PATCH and the `UiGridMenus` component on `UiFeatures` /
  `UiFeaturesPatch`; the web seed uses the generated type directly.

## What is NOT here (deferred, not dropped)

Single server-side bulk endpoint, copy with headers / multiple ranges,
paste preview, header matching, live status bar, paste creating rows,
totals export, context menu. No formulas and no editable computed
columns, ever, in this group. The totals endpoint + totals row ship in
G3-2; copy + paste + fill UI ships in C3-3; the live status bar +
totals in export ship in C3-4; the full test suite (Playwright EN + AR
+ 390px) is completed in C3-3.
