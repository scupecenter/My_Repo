-- 202701011605: the record-open choice gains an organization default `record_open` (drawer, page; default drawer) in ui_pref_options() and ui_pref_defaults().
-- Mirror of this file: db/sql/202701011605_record_open_pref.sql (kept byte-identical).
--
-- WHY. A register record opens in the side drawer or on its own full page (decision V5): the person chooses, kept in their own draft store.
-- The proposal (K-1, DAY1-31) also asks for an organization default, so a person without a personal choice sees what the organization chose.
-- The personal appearance framework (users.ui_prefs, organization defaults, the admin personal-choice lock, the audited idm_update_own_profile
-- door, the Settings > Identity editors) already carries each per-user choice, so this one joins it as a dimension instead of a column and a
-- door of its own.
--
-- WHAT THIS ADDS. `record_open` ('drawer', 'page'; default 'drawer' = today's behavior) in ui_pref_options() and ui_pref_defaults().
-- ui_prefs_sanitize() reads the options list, so the dimension is accepted, validated, audited, defaulted and locked with no further code.
--
-- HOW. Since 202612282201_catalogue_fill_readers both functions read their document from cat_enum_item rows, so the dimension is two
-- catalogue rows written through the 99999991 writer, not a patch of stored function text (ARC-03). This carrier first carried the
-- dimension as legacy 10580_record_open_pref (mirror transfer from #3964); the ARC-05 naming gate refuses a new legacy number, and its
-- anchor patch would also have broken 9641_confirm_prefs on a fresh install and found no anchor after the catalogue fill, so the
-- migration is renumbered to this timestamp and rewritten as catalogue rows with the same effect. ord 21 appends after the 20
-- dimensions the fill wrote. Idempotent: the writer upserts by (catalogue, key), so running twice leaves the same rows.
-- No table, no column, no permission, no role or grant change.

SELECT public.cat_enum_item_upsert(
  'ui_pref_options', 'record_open', '["drawer", "page"]'::jsonb, 21, '202701011605');
SELECT public.cat_enum_item_upsert(
  'ui_pref_defaults', 'record_open', '"drawer"'::jsonb, 21, '202701011605');
