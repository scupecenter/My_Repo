-- 0998: the appearance dimensions gain `chart_palette` and `chart_text` (chart colours and chart text size; uniformity item 8 / Unified Layout).
-- Mirror of this file: apps/api/prisma/migrations/0998_chart_prefs/migration.sql (kept byte-identical).
--
-- WHY. Every chart reads its colours and text from one place (the EChart wrapper). The personal appearance framework (users.ui_prefs, the
-- organization defaults in Settings > Identity, the admin personal-choice lock, the audited idm_update_own_profile door) already carries each
-- per-user choice, so these two join it as dimensions, as `settings_mode` did in 0842, instead of a column and a door of their own.
--
-- WHAT THIS ADDS. `chart_palette` ('default' = the theme colours, today's look; 'colourblind' = a colour-blind safe set; 'mono' = greys) and
-- `chart_text` ('small', 'standard' = today's size, 'large') in ui_pref_options() and ui_pref_defaults(). ui_prefs_sanitize() reads the options
-- list, so the dimensions are accepted, validated, audited, defaulted and locked with no further code.
--
-- Idempotent in-place patch (as 0842): the stored function text is edited only when the dimension is missing. Safe to run twice.
-- No table, no column, no permission, no role or grant change.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.ui_pref_options()'::regprocedure);
  IF position('chart_palette' IN def) = 0 THEN
    IF position($c$'settings_mode', ARRAY['basic', 'advanced'])$c$ IN def) > 0 THEN
      def := replace(def, $c$'settings_mode', ARRAY['basic', 'advanced'])$c$, $c$'settings_mode', ARRAY['basic', 'advanced'],
    'chart_palette', ARRAY['default', 'colourblind', 'mono'],
    'chart_text', ARRAY['small', 'standard', 'large'])$c$);
    ELSE
      RAISE EXCEPTION 'ui_pref_options: the settings_mode dimension was not found';
    END IF;
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.ui_pref_defaults()'::regprocedure);
  IF position('chart_palette' IN def) = 0 THEN
    IF position('"settings_mode": "advanced"' IN def) = 0 THEN RAISE EXCEPTION 'ui_pref_defaults: the settings_mode default was not found'; END IF;
    def := replace(def, '"settings_mode": "advanced"', '"settings_mode": "advanced", "chart_palette": "default", "chart_text": "standard"');
    EXECUTE def;
  END IF;
END $$;
