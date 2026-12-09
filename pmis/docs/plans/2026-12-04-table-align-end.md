# Plan: table text alignment End

Status (checked against main 2026-12-09): 6 of 6 points executed, 0 open.

Migration 4990 (mirror `db/sql/4990_table_align_end.sql`, byte identical to the prisma migration), contract 0.15.4990. Spec `docs/spec/table-align-end.md`.

1. Migration: patch the `align` check of `admin_set_table_display` to `start`, `center`, `end` (idempotent, loud if the anchor text differs), one audit row.
2. API: saved-view `display.align` enum.
3. Contract: `TableDisplay.align` and the saved-view display enum, history line 0.15.4990, `schema.d.ts` by hand.
4. Web: type `DisplayOpts.align`, clean function of saved prefs, Layout panel and Settings radios, `tstd.align_end` (EN, AR), `[data-talign='end']` rules, mock validation.
5. Tests: API `w8-table-display.test.ts` (end accepted, `right` refused), web `tableAlignEnd.test.tsx`, stylesheet rule test in `WideTable.align.test.tsx`.
6. Docs: spec, HANDOVER row, Arabic changelog fragment, contract history line.

## Done (verified 2026-12-09)

- Migration patching the align check to start, center, end with a loud anchor check and one audit row: migration 4990_table_align_end.
- Saved-view display align enum in the API: the saved-views module.
- Contract TableDisplay.align and the saved-view display enum with the history line: contracts/openapi.yaml.
- Web type, clean function, layout panel and settings radios, EN and AR strings, the end-alignment style rules: apps/web/src/components/TableStandard.tsx and apps/web/src/styles/index.css with the tstd.align_end key in both string files.
- Tests: apps/api/test/w8-table-display.test.ts and apps/web/src/components/WideTable.align.test.tsx.
- Docs: the spec, the handover row and the changelog fragment.
