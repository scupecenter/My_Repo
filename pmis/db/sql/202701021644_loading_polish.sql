-- 202701021644_loading_polish (work item LP): KPI totals count up to their value and lists/tables/text show a skeleton while data arrives, as configured in Settings > Screens > Interface.
-- ui.features (the guarded setting) gains one section:
--   loading {enabled, level} - count-up numbers and skeleton loading on (default) or off; level full (shimmer sweep, 600 ms count-up, default) or subtle (static blocks, 300 ms count-up).
--   The operating-system or user reduced-motion choice (Settings > Screens > Motion) always wins over both.
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base),
-- so every section added by other migrations stays. No table, no permission change.
-- Mirror: apps/api/prisma/migrations/202701021644_loading_polish/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"loading": {"enabled": true, "level": "full"}, ';
  list_marker text := '''data_hub'', ''map''';
  list_add text := '''data_hub'', ''map'', ''loading''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'loading';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/loading', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'level') THEN errs := errs || public.reg_err_item('/sections/loading/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'enabled' IS NOT NULL AND jsonb_typeof(s -> 'enabled') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/loading/enabled', 'invalid', 'A boolean.');
      END IF;
      IF s -> 'level' IS NOT NULL AND (jsonb_typeof(s -> 'level') IS DISTINCT FROM 'string' OR NOT (s ->> 'level' = ANY (ARRAY['full', 'subtle']))) THEN
        errs := errs || public.reg_err_item('/sections/loading/level', 'invalid', 'One of: full, subtle.');
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"loading"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/loading' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list tail to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
END $$;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('loading_polish_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section loading added to ui.features'),
        'KPI totals count up and lists, tables and text show a skeleton while data arrives, as set in Settings (migration 1940, LP, contract 0.15.1940).');
