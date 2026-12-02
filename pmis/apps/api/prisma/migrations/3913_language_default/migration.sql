-- 3913_language_default (contract 0.15.3913, settings deep review item 23): the appearance dimensions gain `language`.
-- Mirror of this file: db/sql/3913_language_default.sql (kept byte-identical).
--
-- WHY. The language (and with it the direction, right-to-left for Arabic) had no organization default: a screen started in the code
-- language until the person picked one. The personal appearance framework (users.ui_prefs, the organization defaults in Settings >
-- Identity, the admin personal-choice lock, the audited idm_update_own_profile door, My profile > Appearance) already carries each
-- per-user choice, so the language joins it as a dimension (as settings_mode did in 0842) instead of a table and a door of its own.
--
-- WHAT THIS ADDS. In ui_pref_options() and ui_pref_defaults():
--   language  ('default', 'ar', 'en'),  default 'default' = as before (the person's own saved language, else the code language)
-- ui_prefs_sanitize() reads the options list, so the dimension is accepted, validated, audited, defaulted and locked with no further code.
-- The web reads the effective set it already receives: a personal choice wins over the organization default, and a language already
-- chosen in a browser stays (the top-bar button writes the dimension too, so the choice follows the person to a new device).
--
-- Idempotent in-place patch (as 0581 and 0842): the stored function text is edited only when the dimension is missing. Safe to run twice.
-- No table, no column, no setting key, no permission, no role or grant change.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.ui_pref_options()'::regprocedure);
  IF position('language' IN def) = 0 THEN
    IF position($c$'settings_mode', ARRAY['basic', 'advanced'])$c$ IN def) > 0 THEN
      def := replace(def, $c$'settings_mode', ARRAY['basic', 'advanced'])$c$, $c$'settings_mode', ARRAY['basic', 'advanced'],
    'language', ARRAY['default', 'ar', 'en'])$c$);
    ELSE
      RAISE EXCEPTION 'ui_pref_options: the settings_mode dimension was not found';
    END IF;
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.ui_pref_defaults()'::regprocedure);
  IF position('language' IN def) = 0 THEN
    IF position('"settings_mode": "advanced"' IN def) = 0 THEN RAISE EXCEPTION 'ui_pref_defaults: the settings_mode default was not found'; END IF;
    def := replace(def, '"settings_mode": "advanced"', '"settings_mode": "advanced", "language": "default"');
    EXECUTE def;
  END IF;
END $$;
