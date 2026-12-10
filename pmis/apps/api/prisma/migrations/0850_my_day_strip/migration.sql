-- 0850_my_day_strip (work item N-076): the "My day" strip on Home is configurable in Settings > Screens > Interface.
-- ui.features (the guarded setting) gains one section:
--   my_day {enabled, change_days} - show the strip, and how far back "followed sites changed" reaches (days).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base),
-- so every section added by other migrations stays. No table, no permission change.
-- Mirror: db/sql/850_my_day_strip.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"my_day": {"enabled": true, "change_days": 3}, ';
  list_marker text := '''panel'', ''data_hub'', ''map''';
  list_add text := '''panel'', ''data_hub'', ''map'', ''my_day''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'my_day';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/my_day', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'change_days') THEN errs := errs || public.reg_err_item('/sections/my_day/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'enabled' IS NOT NULL AND jsonb_typeof(s -> 'enabled') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/my_day/enabled', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'change_days' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'change_days') IS DISTINCT FROM 'number' OR (s ->> 'change_days') !~ '^[0-9]+$' THEN
          errs := errs || public.reg_err_item('/sections/my_day/change_days', 'invalid', 'A whole number of days from 1 to 30.');
        ELSIF (s ->> 'change_days')::integer < 1 OR (s ->> 'change_days')::integer > 30 THEN
          errs := errs || public.reg_err_item('/sections/my_day/change_days', 'out_of_range', 'From 1 to 30 days.');
        END IF;
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('my_day' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('my_day' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list tail to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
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
VALUES ('my_day_strip_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section my_day added to ui.features'),
        'The My day strip on Home is configurable in Settings (migration 0850, work item N-076, contract 0.15.850).');
