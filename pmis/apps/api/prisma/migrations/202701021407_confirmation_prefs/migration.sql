-- 1390: the appearance dimensions gain `show_confirmations` and `confirm_countdown` (Settings redesign: personal "Show confirmations" switch and the
-- length of the countdown on high-risk confirmations).
-- Mirror of this file: apps/api/prisma/migrations/202701021407_confirmation_prefs/migration.sql (kept byte-identical).
--
-- WHY. Both choices were first saved per browser (lib/confirmPrefs.ts). The owner chose the server so they follow the person across devices and so the
-- organization can set a default countdown. The personal appearance framework (users.ui_prefs, organization defaults, the admin personal-choice lock, the
-- audited idm_update_own_profile door, the Settings > Identity editors) already carries each per-user choice, so these join it as two dimensions.
--
-- WHAT THIS ADDS. `show_confirmations` ('on' = today, 'off') and `confirm_countdown` ('0' = no wait, '3', '5' = default, '8', '10', '15', '30' seconds)
-- in ui_pref_options() and ui_pref_defaults(). ui_prefs_sanitize() reads the options list, so the dimensions are accepted, validated, audited,
-- defaulted and locked with no further code. Values are strings like every other dimension.
--
-- Idempotent in-place patch (as 0581 and 0842): the stored function text is edited only when the dimension is missing. Safe to run twice.
-- No table, no column, no permission, no role or grant change. Nothing in Security is touched.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.ui_pref_options()'::regprocedure);
  IF position('show_confirmations' IN def) = 0 THEN
    IF position($c$'settings_mode', ARRAY['basic', 'advanced'])$c$ IN def) > 0 THEN
      def := replace(def, $c$'settings_mode', ARRAY['basic', 'advanced'])$c$, $c$'settings_mode', ARRAY['basic', 'advanced'],
    'show_confirmations', ARRAY['on', 'off'],
    'confirm_countdown', ARRAY['0', '3', '5', '8', '10', '15', '30'])$c$);
    ELSE
      RAISE EXCEPTION 'ui_pref_options: the settings_mode dimension was not found';
    END IF;
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.ui_pref_defaults()'::regprocedure);
  IF position('show_confirmations' IN def) = 0 THEN
    IF position('"settings_mode": "advanced"' IN def) = 0 THEN RAISE EXCEPTION 'ui_pref_defaults: the settings_mode default was not found'; END IF;
    def := replace(def, '"settings_mode": "advanced"', '"settings_mode": "advanced", "show_confirmations": "on", "confirm_countdown": "5"');
    EXECUTE def;
  END IF;
END $$;
