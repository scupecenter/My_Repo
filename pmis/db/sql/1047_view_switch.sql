-- 1047_view_switch: one view switch for calendars (month, week, day, agenda) and register tabs. The default calendar view and whether a screen remembers the last view are set in Settings > Screens > View switch.
-- ui.features (the guarded setting) gains one section:
--   view_switch {calendar_default, remember} - calendar_default: month, week, day or agenda (default month); remember: true or false (default false, the last view a person chose on a screen stays on that device).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base), so every section added by other migrations stays. No table, no permission change.
-- Mirror: apps/api/prisma/migrations/1047_view_switch/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"view_switch": {"calendar_default": "month", "remember": false}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''view_switch'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'view_switch';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/view_switch', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('calendar_default', 'remember') THEN errs := errs || public.reg_err_item('/sections/view_switch/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'calendar_default' IS NOT NULL AND (jsonb_typeof(s -> 'calendar_default') <> 'string' OR (s ->> 'calendar_default') NOT IN ('month', 'week', 'day', 'agenda')) THEN
        errs := errs || public.reg_err_item('/sections/view_switch/calendar_default', 'invalid', 'month, week, day or agenda.');
      END IF;
      IF s -> 'remember' IS NOT NULL AND jsonb_typeof(s -> 'remember') <> 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/view_switch/remember', 'invalid', 'true or false.');
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"view_switch"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/view_switch' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('view_switch_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section view_switch added to ui.features'),
        'The view switch (default calendar view, remembering the last view) is configurable in Settings (migration 1047, contract 0.15.1047).');
