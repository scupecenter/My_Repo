## feat: register grids — the fill family (drag handle + serial fill + Ctrl+Enter + cut) (C3-2)

Stacks on the G3-1 grid editing core (migration 10010, PR #3938): the write core, bulk id, guards and paste conversion already landed there and are not repeated here.

### Added
- Migration 10400: `ui.features` `grid_menus` gains the three fill/cut keys — `fill_pattern` ('series' | 'copy', default 'series'), `clear_number` ('null' | 'zero', default 'null'), `clear_text` ('empty' | 'null', default 'empty') — seed default + validator, patched in place on top of migration 10010.
- Drag fill handle on the selection's end cell (RTL-aware, inline-end bottom corner) + `Fill series` / `Fill down` buttons in the selection bar (the touch alternative): drag down fills the series, drag right copies the anchor column into the dragged columns; a live preview shows the first values before the write.
- Sequential fill `apps/web/src/lib/rangeFill.ts`: the pattern comes from TWO anchors, never one — numbers (step), dates (day step, or month step for the same day of consecutive months), weekdays (English + Arabic), list fields (cycle through the catalogue options, wraps). One anchor only copies. `grid_menus.fill_pattern` ('series' | 'copy', default 'series').
- Ctrl+Enter fills the range with the anchor cell's stored value (raw value, not a text round-trip); the anchor must be editable or the write refuses it.
- Cut (Ctrl+X + bar button): copy the range as TSV, then clear it as one bulk operation with one undo. The clear value is explicit per type — text to empty (or null), number to null (or 0 only when the org chose it), date/list to null — a cut never fabricates a zero. The cleared range stays visibly marked until the next action or Escape. `grid_menus.clear_number` ('null' | 'zero', default 'null'), `grid_menus.clear_text` ('empty' | 'null', default 'empty').
- Range selection `apps/web/src/lib/useRangeGrid.ts` + `RangeSelectionBar`: Shift+click / Shift+arrows extend, Escape clears, progress + cancel, pre-confirm above 100 cells, one-step bulk undo, done + skipped-by-reason counts in the bar. A cell that already holds the value is not written (`unchanged`).
- `contracts/openapi.yaml` + `web/src/api/schema.d.ts` now carry `bulk_action_id` on the record PATCH and the `UiGridMenus` component on `UiFeatures` / `UiFeaturesPatch`; the web seed uses the generated type directly (no intersection).
- `grid_menus` settings UI in Settings > Screens > Interface (totals, paste limit, fill pattern, cut values) + `range.*` i18n keys (Arabic + English).
- Tests: vitest for `rangeFill` / `rangeCut` / the object-option list paste / the carried-value write / the unchanged skip; API tests for the three new `grid_menus` keys.

### Follow-ups (not in this PR)
- The totals endpoint ships in G3-2; the totals row over filtered rows ships there too.
- Copy with headers / multiple ranges / paste preview / header matching / context menu ship in C3-3 on top of this PR; the live status bar + totals in export ship in C3-4; the virtualised grid view gets the same hook in C3-6.
