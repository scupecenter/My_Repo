# Plan: frozen columns in Site Hub

1. `lib/frozenColsPref.ts`: personal store in the drafts API, clean-up of the list (max 3, whole, distinct, not # or Site ID).
2. WideTable: optional `frozenKeys` (sticky header and cells, offsets from widths).
3. SitesWideTable: frozen columns first, no group header, skipped when the scope lacks them.
4. Settings > Screens > Tables: `FrozenColumnsSettings` card, EN and AR text.
5. Tests, spec, HANDOVER row, Arabic fragment.
6. TableKit grids (owner OK): `Prefs.frozen`, `withFrozen`, `toggleFrozen`, the pin switch in ColumnMenu, `pin(..., tbl.cols)` in StandardTable and LogTable, tests.
