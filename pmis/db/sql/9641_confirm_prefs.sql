-- 9641: confirmation preferences as personal appearance dimensions (item 1362; contract 0.15.9641).
-- Renumbered from 1390 (stale: main is at 9611; see must-have م-3). Mirror: db/sql/9641_confirm_prefs.sql (kept byte-identical).
--
-- WHAT THIS ADDS. `show_confirmations` ('on', 'off'; default 'on') and `confirm_countdown` ('0', '3', '5', '8', '10', '15', '30'
-- seconds; default '0', off until the user chooses a delay) in ui_pref_options() and ui_pref_defaults().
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

-- Registry declaration (settings engine, migrations 9639/9640): the two confirmation preferences are declared
-- once in settings_registry (user scope, editor section, declared choices and defaults, consumers) when the
-- registry exists. This change contributes the registry rows and the screen only; it declares no second
-- catalogue. Guarded so the migration also runs before the registry lands.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'settings_registry' AND column_name = 'scopes') THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, scopes, validation, editor, audit_policy, consumers)
    VALUES
      ('ui.show_confirmations', 'ui', 'text', '"on"'::jsonb, NULL, '/settings/interface',
       'Whether confirmation dialogs are shown; off skips the bulk-action confirmation, destructive confirmations still show.',
       'confirmation preferences (9641)', ARRAY['user'], '{"enum":["on","off"]}'::jsonb,
       '{"control":"switch","section":"screens/interface","label_en":"Show confirmations","label_ar":"إظهار التأكيدات","order":0}'::jsonb,
       '{"reason_required":false,"step_up":false,"confirm":false}'::jsonb,
       '[{"surface":"web","route":"/settings/interface","en":"Confirmation dialogs on the web","ar":"حوارات التأكيد في الويب"},{"surface":"mobile","route":null,"en":"Confirmation dialogs on mobile","ar":"حوارات التأكيد في الموبايل"},{"surface":"connect","route":null,"en":"Confirmation dialogs in Connect","ar":"حوارات التأكيد في Connect"}]'::jsonb),
      ('ui.confirm_countdown', 'ui', 'text', '"0"'::jsonb, NULL, '/settings/interface',
       'Seconds a destructive confirmation waits before its submit button enables; 0 is no delay.',
       'confirmation preferences (9641)', ARRAY['user'], '{"enum":["0","3","5","8","10","15","30"]}'::jsonb,
       '{"control":"select","section":"screens/interface","label_en":"Confirmation countdown","label_ar":"العد التنازلي للتأكيد","order":1}'::jsonb,
       '{"reason_required":false,"step_up":false,"confirm":false}'::jsonb,
       '[{"surface":"web","route":"/settings/interface","en":"Destructive confirmation countdown on the web","ar":"العد التنازلي لتأكيد الحذف في الويب"},{"surface":"mobile","route":null,"en":"Destructive confirmation countdown on mobile","ar":"العد التنازلي لتأكيد الحذف في الموبايل"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;
