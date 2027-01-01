-- 1403 UX-13 phase 4: the small on/off display toggles kept in the browser move into the existing appearance frame (users.ui_prefs, organization defaults in
-- ui_pref_defaults, the admin personal-choice lock). Mirror of this file: apps/api/prisma/migrations/1403_ui_prefs_toggles/migration.sql (byte-identical).
--
-- WHY. A switch kept in one browser is lost with a new device and cannot get an organization default or a lock. The frame (0241, patched by 0581 and 0842)
-- already accepts, validates, audits, defaults and locks every dimension from ui_pref_options(), so each toggle joins it as a dimension.
--
-- WHAT THIS ADDS. Ten dimensions with the values 'on' (default, today's behavior) and 'off': celebrate, swipe, availability, role_meaning, profile_preview, copy_link, skip_link, peek_keys, filter_folders, table_options.
-- They replace the browser keys pmis.celebrate, pmis.swipe, pmis.availability, pmis.roleMeaning, pmis.profilePreview and pmis.extra.<copy_link|skip_link|peek_keys|filter_folders|table_options>.
--
-- Idempotent in-place patch (as 0581 and 0842): the stored function text is edited only when the dimension is missing. Safe to run twice.
-- No table, no column, no permission, no role or grant change.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.ui_pref_options()'::regprocedure);
  IF position('table_options' IN def) = 0 THEN
    IF position($c$'settings_mode', ARRAY['basic', 'advanced']$c$ IN def) = 0 THEN
      RAISE EXCEPTION 'ui_pref_options: the settings_mode dimension was not found';
    END IF;
    def := replace(def, $c$'settings_mode', ARRAY['basic', 'advanced']$c$, $c$'settings_mode', ARRAY['basic', 'advanced'],
    'celebrate', ARRAY['on', 'off'],
    'swipe', ARRAY['on', 'off'],
    'availability', ARRAY['on', 'off'],
    'role_meaning', ARRAY['on', 'off'],
    'profile_preview', ARRAY['on', 'off'],
    'copy_link', ARRAY['on', 'off'],
    'skip_link', ARRAY['on', 'off'],
    'peek_keys', ARRAY['on', 'off'],
    'filter_folders', ARRAY['on', 'off'],
    'table_options', ARRAY['on', 'off']$c$);
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.ui_pref_defaults()'::regprocedure);
  IF position('table_options' IN def) = 0 THEN
    IF position('"settings_mode": "advanced"' IN def) = 0 THEN RAISE EXCEPTION 'ui_pref_defaults: the settings_mode default was not found'; END IF;
    def := replace(def, '"settings_mode": "advanced"', '"settings_mode": "advanced", "celebrate": "on", "swipe": "on", "availability": "on", "role_meaning": "on", "profile_preview": "on", "copy_link": "on", "skip_link": "on", "peek_keys": "on", "filter_folders": "on", "table_options": "on"');
    EXECUTE def;
  END IF;
END $$;
