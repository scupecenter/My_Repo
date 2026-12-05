-- 2774_format_prefs (contract 0.15.2774, settings review item 2): the appearance dimensions gain `date_style`, `digits` and `week_start`.
-- Mirror of this file: apps/api/prisma/migrations/2774_format_prefs/migration.sql (kept byte-identical).
--
-- WHY. Dates, digits and the first day of the week were fixed in about fourteen screens. The personal appearance framework (users.ui_prefs, the organization
-- defaults in Settings > Identity, the admin personal-choice lock, the audited idm_update_own_profile door, My profile > Appearance) already carries each per-user
-- choice, so these join it as dimensions (as settings_mode did in 0842) instead of a table and a door of their own.
--
-- WHAT THIS ADDS. In ui_pref_options() and ui_pref_defaults():
--   date_style  ('medium', 'numeric', 'iso'),           default 'medium'  = the style the screens showed before (2 Dec 2026)
--   digits      ('auto', 'latin', 'arabic'),             default 'auto'    = the digits each screen showed before
--   week_start  ('default', 'sat', 'sun', 'mon'),        default 'default' = the first day each screen used before
-- ui_prefs_sanitize() reads the options list, so the dimensions are accepted, validated, audited, defaulted and locked with no further code.
--
-- Idempotent in-place patch (as 0581 and 0842): the stored function text is edited only when a dimension is missing. Safe to run twice.
-- No table, no column, no setting key, no permission, no role or grant change.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.ui_pref_options()'::regprocedure);
  IF position('date_style' IN def) = 0 THEN
    IF position($c$'settings_mode', ARRAY['basic', 'advanced'])$c$ IN def) > 0 THEN
      def := replace(def, $c$'settings_mode', ARRAY['basic', 'advanced'])$c$, $c$'settings_mode', ARRAY['basic', 'advanced'],
    'date_style', ARRAY['medium', 'numeric', 'iso'],
    'digits', ARRAY['auto', 'latin', 'arabic'],
    'week_start', ARRAY['default', 'sat', 'sun', 'mon'])$c$);
    ELSE
      RAISE EXCEPTION 'ui_pref_options: the settings_mode dimension was not found';
    END IF;
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.ui_pref_defaults()'::regprocedure);
  IF position('date_style' IN def) = 0 THEN
    IF position('"settings_mode": "advanced"' IN def) = 0 THEN RAISE EXCEPTION 'ui_pref_defaults: the settings_mode default was not found'; END IF;
    def := replace(def, '"settings_mode": "advanced"', '"settings_mode": "advanced", "date_style": "medium", "digits": "auto", "week_start": "default"');
    EXECUTE def;
  END IF;
END $$;
