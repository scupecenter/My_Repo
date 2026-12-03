-- 0991: the appearance dimensions gain `colour_vision` (R2-4, themes: colour-blind safe status colours).
-- Mirror of this file: apps/api/prisma/migrations/0991_colour_vision/migration.sql (kept byte-identical).
--
-- WHY. The personal appearance framework (users.ui_prefs, organization defaults, the admin personal-choice lock, the audited
-- idm_update_own_profile door, the Settings > Identity editors) already carries each per-user look choice (density, radius, accent, contrast, motion).
-- A colour-blind safe option joins it as one more dimension instead of a column and a door of its own.
--
-- WHAT THIS ADDS. `colour_vision` ('standard', 'safe'; default 'standard' = today's colours) in ui_pref_options() and ui_pref_defaults().
-- ui_prefs_sanitize() reads the options list, so the dimension is accepted, validated, audited, defaulted and locked with no further code.
--
-- Idempotent in-place patch (as 0842 and 0990): the stored function text is edited only when the dimension is missing. Safe to run twice.
-- No table, no column, no permission, no role or grant change.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.ui_pref_options()'::regprocedure);
  IF position('colour_vision' IN def) = 0 THEN
    IF position($c$'depth', ARRAY['flat', 'standard', 'raised'])$c$ IN def) > 0 THEN
      def := replace(def, $c$'depth', ARRAY['flat', 'standard', 'raised'])$c$, $c$'depth', ARRAY['flat', 'standard', 'raised'],
    'colour_vision', ARRAY['standard', 'safe'])$c$);
    ELSE
      RAISE EXCEPTION 'ui_pref_options: the depth dimension was not found';
    END IF;
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.ui_pref_defaults()'::regprocedure);
  IF position('colour_vision' IN def) = 0 THEN
    IF position('"depth": "standard"' IN def) = 0 THEN RAISE EXCEPTION 'ui_pref_defaults: the depth default was not found'; END IF;
    def := replace(def, '"depth": "standard"', '"depth": "standard", "colour_vision": "standard"');
    EXECUTE def;
  END IF;
END $$;
