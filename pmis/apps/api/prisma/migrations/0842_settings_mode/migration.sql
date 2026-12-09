-- 0842: the appearance dimensions gain `settings_mode` (Settings in Basic or Advanced mode; review backlog N-051).
-- Mirror of this file: apps/api/prisma/migrations/0842_settings_mode/migration.sql (kept byte-identical).
--
-- WHY. Settings has many tabs; most people need few. The personal appearance framework (users.ui_prefs, organization defaults, the admin
-- personal-choice lock, the audited idm_update_own_profile door, the Settings > Identity editors) already carries each per-user choice, so this
-- one joins it as a dimension instead of a column and a door of its own.
--
-- WHAT THIS ADDS. `settings_mode` ('basic', 'advanced'; default 'advanced' = today's behavior) in ui_pref_options() and ui_pref_defaults().
-- ui_prefs_sanitize() reads the options list, so the dimension is accepted, validated, audited, defaulted and locked with no further code.
--
-- Idempotent in-place patch (as 0581): the stored function text is edited only when the dimension is missing. Safe to run twice.
-- No table, no column, no permission, no role or grant change.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.ui_pref_options()'::regprocedure);
  IF position('settings_mode' IN def) = 0 THEN
    IF position($c$'more_menu', ARRAY['list', 'grid'])$c$ IN def) > 0 THEN
      def := replace(def, $c$'more_menu', ARRAY['list', 'grid'])$c$, $c$'more_menu', ARRAY['list', 'grid'],
    'settings_mode', ARRAY['basic', 'advanced'])$c$);
    ELSE
      RAISE EXCEPTION 'ui_pref_options: the more_menu dimension was not found';
    END IF;
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.ui_pref_defaults()'::regprocedure);
  IF position('settings_mode' IN def) = 0 THEN
    IF position('"more_menu": "list"' IN def) = 0 THEN RAISE EXCEPTION 'ui_pref_defaults: the more_menu default was not found'; END IF;
    def := replace(def, '"more_menu": "list"', '"more_menu": "list", "settings_mode": "advanced"');
    EXECUTE def;
  END IF;
END $$;
