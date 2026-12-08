-- 8903_cpm_settings (contract 0.15.8903, GAP2-03 critical path method): the critical path of the site timeline gets a real method (floats against a finish date) and its settings.
-- ui.features (the guarded setting, Settings > Screens > Interface) gains one section:
--   cpm {enabled, show_float, near_days, deadline, deadline_offset_days, min_duration_days}
--   enabled (true), show_float (true), near_days 0..90 (5: a stage with this many days of float or less is "near critical"), deadline baseline|none (baseline: the finish date the
--   baselines give; none: the site's own finish, so a chain shows no float), deadline_offset_days -365..365 (0), min_duration_days 0..30 (0: no stage is shorter than this).
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base). No table, no grant, no permission key.
-- Mirror: apps/api/prisma/migrations/8903_cpm_settings/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"cpm": {"enabled": true, "show_float": true, "near_days": 5, "deadline": "baseline", "deadline_offset_days": 0, "min_duration_days": 0}, ';
  list_marker text := '''finance_hub'') THEN errs := errs || public.reg_err_item(''/sections/'' || k';
  list_add text := '''finance_hub'', ''cpm'') THEN errs := errs || public.reg_err_item(''/sections/'' || k';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'cpm';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/cpm', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'show_float', 'near_days', 'deadline', 'deadline_offset_days', 'min_duration_days') THEN errs := errs || public.reg_err_item('/sections/cpm/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'enabled' IS NOT NULL AND jsonb_typeof(s -> 'enabled') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/cpm/enabled', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'show_float' IS NOT NULL AND jsonb_typeof(s -> 'show_float') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/cpm/show_float', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'deadline' IS NOT NULL AND (jsonb_typeof(s -> 'deadline') IS DISTINCT FROM 'string' OR (s ->> 'deadline') NOT IN ('baseline', 'none')) THEN
        errs := errs || public.reg_err_item('/sections/cpm/deadline', 'invalid', 'baseline or none.');
      END IF;
      IF s -> 'near_days' IS NOT NULL AND (jsonb_typeof(s -> 'near_days') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'near_days') ~ '^[0-9]{1,3}$' THEN (s ->> 'near_days')::int NOT BETWEEN 0 AND 90 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/cpm/near_days', 'out_of_range', 'A whole number from 0 to 90.');
      END IF;
      IF s -> 'min_duration_days' IS NOT NULL AND (jsonb_typeof(s -> 'min_duration_days') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'min_duration_days') ~ '^[0-9]{1,2}$' THEN (s ->> 'min_duration_days')::int NOT BETWEEN 0 AND 30 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/cpm/min_duration_days', 'out_of_range', 'A whole number from 0 to 30.');
      END IF;
      IF s -> 'deadline_offset_days' IS NOT NULL AND (jsonb_typeof(s -> 'deadline_offset_days') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'deadline_offset_days') ~ '^-?[0-9]{1,3}$' THEN (s ->> 'deadline_offset_days')::int NOT BETWEEN -365 AND 365 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/cpm/deadline_offset_days', 'out_of_range', 'A whole number from -365 to 365.');
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"cpm"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/cpm' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list tail to patch (the last section name moved)'; END IF;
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
