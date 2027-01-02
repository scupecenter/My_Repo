# Plan: table text alignment End

Migration 4990 (mirror `db/sql/202701021650_table_align_end.sql`, byte identical to the prisma migration), contract 0.15.4990. Spec `docs/spec/table-align-end.md`.

1. Migration: patch the `align` check of `admin_set_table_display` to `start`, `center`, `end` (idempotent, loud if the anchor text differs), one audit row.
2. API: saved-view `display.align` enum.
3. Contract: `TableDisplay.align` and the saved-view display enum, history line 0.15.4990, `schema.d.ts` by hand.
4. Web: type `DisplayOpts.align`, clean function of saved prefs, Layout panel and Settings radios, `tstd.align_end` (EN, AR), `[data-talign='end']` rules, mock validation.
5. Tests: API `w8-table-display.test.ts` (end accepted, `right` refused), web `tableAlignEnd.test.tsx`, stylesheet rule test in `WideTable.align.test.tsx`.
6. Docs: spec, HANDOVER row, Arabic changelog fragment, contract history line.
