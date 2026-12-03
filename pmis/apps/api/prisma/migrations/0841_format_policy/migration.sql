-- 0841_format_policy: one place decides how numbers and dates are written (N-012, N-060). One additive change: the section "format" of the guarded ui.features
--   setting (Settings > Screens > Interface): `digits` ('latn' Latin digits, the default, or 'native' the digits of the language) and `date_style` ('medium', the default,
--   or 'short'). Screens read them through one helper (lib/format.ts). No table, no permission change. The stored text of ui_features_seed() and ui_features_validate()
--   is patched IN PLACE and idempotently (never rebuilt from an old base), so every section added by other migrations stays.
-- Mirror: db/sql/841_format_policy.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"format": {"digits": "latn", "date_style": "medium"}, ';
  list_marker text := '''panel'', ''data_hub'', ''map''';
  list_add text := '''panel'', ''data_hub'', ''map'', ''format''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'format';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/format', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('digits', 'date_style') THEN errs := errs || public.reg_err_item('/sections/format/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF jsonb_typeof(s -> 'digits') IS DISTINCT FROM 'string' OR (s ->> 'digits') NOT IN ('latn', 'native') THEN
        errs := errs || public.reg_err_item('/sections/format/digits', 'invalid', 'latn or native.'); END IF;
      IF jsonb_typeof(s -> 'date_style') IS DISTINCT FROM 'string' OR (s ->> 'date_style') NOT IN ('medium', 'short') THEN
        errs := errs || public.reg_err_item('/sections/format/date_style', 'invalid', 'medium or short.'); END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"format": {' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/format' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('format_policy_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section format added to ui.features', 'digits', 'latn', 'date_style', 'medium'),
        'Number and date format setting section, defaults keep today''s look (migration 0841, contract 0.15.841).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
