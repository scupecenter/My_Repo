-- 0990: the appearance dimensions gain `motion_level`, `motion_speed` and `depth` (MO-6, Motion levels and look; proposed; decision rests with the project owner).
-- Mirror of this file: apps/api/prisma/migrations/0990_motion_levels/migration.sql (kept byte-identical).
--
-- WHY. The personal appearance framework (users.ui_prefs, organization defaults, the admin personal-choice lock, the audited
-- idm_update_own_profile door, the Settings > Identity editors) already carries each per-user look choice (density, radius, accent, menu rail).
-- Motion levels, speed and depth join it as dimensions instead of a column and a door of their own.
--
-- WHAT THIS ADDS. `motion_level` ('off', 'reduced', 'standard', 'expressive'; default 'standard' = today's behavior), `motion_speed`
-- ('fast', 'normal'; default 'normal') and `depth` ('flat', 'standard', 'raised'; default 'standard') in ui_pref_options() and
-- ui_pref_defaults(). ui_prefs_sanitize() reads the options list, so the dimensions are accepted, validated, audited, defaulted and locked
-- with no further code. The older `motion` dimension (full / reduced) is unchanged and still forces reduced motion.
--
-- Idempotent in-place patch (as 0842): the stored function text is edited only when a dimension is missing. Safe to run twice.
-- No table, no column, no permission, no role or grant change.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.ui_pref_options()'::regprocedure);
  IF position('motion_level' IN def) = 0 THEN
    IF position($c$'settings_mode', ARRAY['basic', 'advanced'])$c$ IN def) > 0 THEN
      def := replace(def, $c$'settings_mode', ARRAY['basic', 'advanced'])$c$, $c$'settings_mode', ARRAY['basic', 'advanced'],
    'motion_level', ARRAY['off', 'reduced', 'standard', 'expressive'],
    'motion_speed', ARRAY['fast', 'normal'],
    'depth', ARRAY['flat', 'standard', 'raised'])$c$);
    ELSE
      RAISE EXCEPTION 'ui_pref_options: the settings_mode dimension was not found';
    END IF;
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.ui_pref_defaults()'::regprocedure);
  IF position('motion_level' IN def) = 0 THEN
    IF position('"settings_mode": "advanced"' IN def) = 0 THEN RAISE EXCEPTION 'ui_pref_defaults: the settings_mode default was not found'; END IF;
    def := replace(def, '"settings_mode": "advanced"', '"settings_mode": "advanced", "motion_level": "standard", "motion_speed": "normal", "depth": "standard"');
    EXECUTE def;
  END IF;
END $$;
