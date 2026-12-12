-- 10580: the record-open choice gains an organization default `record_open` (drawer, page; default drawer) in ui_pref_options() and ui_pref_defaults().
-- Mirror of this file: apps/api/prisma/migrations/10580_record_open_pref/migration.sql (kept byte-identical).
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
-- Idempotent in-place patch (as 0581, 0842): the stored function text is edited only when the dimension is missing. Safe to run twice.
-- No table, no column, no permission, no role or grant change.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.ui_pref_options()'::regprocedure);
  IF position('record_open' IN def) = 0 THEN
    IF position($c$'settings_mode', ARRAY['basic', 'advanced'])$c$ IN def) > 0 THEN
      def := replace(def, $c$'settings_mode', ARRAY['basic', 'advanced'])$c$, $c$'settings_mode', ARRAY['basic', 'advanced'],
    'record_open', ARRAY['drawer', 'page'])$c$);
    ELSE
      RAISE EXCEPTION 'ui_pref_options: the settings_mode dimension was not found';
    END IF;
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.ui_pref_defaults()'::regprocedure);
  IF position('record_open' IN def) = 0 THEN
    IF position('"settings_mode": "advanced"' IN def) = 0 THEN RAISE EXCEPTION 'ui_pref_defaults: the settings_mode default was not found'; END IF;
    def := replace(def, '"settings_mode": "advanced"', '"settings_mode": "advanced", "record_open": "drawer"');
    EXECUTE def;
  END IF;
END $$;
