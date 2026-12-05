-- 0994_menu_defaults: the screens an admin hides from the menu for everyone. One additive change: the section "menu" of the guarded ui.features setting
--   (Settings > Screens > Interface and the menu editor): `hidden` is a list of menu keys (at most 200). Default empty. Visibility only: a hidden screen is left
--   out of the menu and the palette; its route, its rights and the rights filter of the menu are unchanged. No table, no permission change. The stored text
--   of ui_features_seed() and ui_features_validate() is patched IN PLACE and idempotently, so every section added by other migrations stays.
-- Mirror: db/sql/0994_menu_defaults.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"menu": {"hidden": []}, ';
  list_marker text := '''panel'', ''data_hub''';
  list_add text := '''panel'', ''data_hub'', ''menu''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'menu';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/menu', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('hidden') THEN errs := errs || public.reg_err_item('/sections/menu/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'hidden' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'hidden') <> 'array' THEN
          errs := errs || public.reg_err_item('/sections/menu/hidden', 'invalid', 'A list of menu keys.');
        ELSIF jsonb_array_length(s -> 'hidden') > 200 THEN
          errs := errs || public.reg_err_item('/sections/menu/hidden', 'out_of_range', 'At most 200 menu keys.');
        ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'hidden') e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ '^[a-z][a-z0-9_.-]{0,60}$' OR (e #>> '{}') = 'dashboard') THEN
          errs := errs || public.reg_err_item('/sections/menu/hidden', 'invalid', 'Menu keys are short lowercase ids; the dashboard cannot be hidden.');
        END IF;
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"menu": {' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/menu' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('menu_defaults_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section menu added to ui.features', 'hidden', '[]'::jsonb),
        'Menu hidden-for-everyone setting section, empty by default (migration 0994, contract 0.15.994).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
