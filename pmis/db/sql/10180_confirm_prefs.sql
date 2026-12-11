-- 10180: confirmation preferences as personal appearance dimensions (item 1362; contract 0.15.10180).
-- Renumbered from 1390 (stale: main is at 9611; see must-have م-3). Mirror: db/sql/10180_confirm_prefs.sql (kept byte-identical).
--
-- WHAT THIS ADDS. `show_confirmations` ('on', 'off'; default 'on') and `confirm_countdown` ('0', '3', '5', '8', '10', '15', '30'
-- seconds; default '5') in ui_pref_options() and ui_pref_defaults().
--   show_confirmations 'off' skips the bulk-action confirmation (the bulk guard runs at once); destructive confirmations still show.
--   confirm_countdown is the delay on the submit button of destructive confirmations (0 = no delay); the countdown reads this
--   preference, there is no second implementation.
-- ui_prefs_sanitize() reads the options list, so both dimensions are accepted, validated, audited, defaulted and locked with no further
-- code — the same way settings_mode joined in 0842.
--
-- Idempotent in-place patch (as 0842/0581): the stored function text is edited only when the dimension is missing. Safe to run twice.
-- No table, no column, no permission, no role or grant change.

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
