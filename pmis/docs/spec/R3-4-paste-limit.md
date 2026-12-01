# R3-4 paste limit setting

Scope: the most cells one table paste or fill may write is a setting instead of a constant in the web code.

- Setting key: `ui.paste_max_cells`. Whole number 50 to 5000. Default 500 (the old fixed value `WIDE_PASTE_MAX`). Version 0 until the first save.
- Migration 1721 (mirror `db/sql/1721_paste_limit.sql`, byte-identical): functions `paste_limit_json()` and `admin_save_paste_limit(int, text, int)`; audit action `paste_limit_update`. `pmis_app` gets EXECUTE on both, as for the other `admin_save_*` functions. No new table, role, policy or permission key.
- API: `GET /settings/paste-limit` (any signed-in person), `PUT /settings/paste-limit` (`admin.settings` edit for all regions, If-Match, reason, audited).
- Web: Settings > Screens > Interface card; `usePasteMaxCells()` feeds `maxPasteCells` of the wide table in Site Master and in register wide view.
- Not in this change: the FR-16 shared validator for pasted values (deferred); the settings change log (0576) does not list this setting; StandardTable paste is a separate stacked PR.
- Tests: API `test/r34-paste-limit.test.ts` (runs in CI), web `pages/settings/pasteLimit.test.tsx`.
