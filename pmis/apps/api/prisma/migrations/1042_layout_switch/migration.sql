-- 1042_layout_switch (work item LI-8): the layout switcher as a row of icon buttons (instead of a list) is set in Settings > Screens > Interface.
-- ui.features (the guarded setting) gains one section:
--   layout_switch {style, max_inline} - style 'icons' (default) or 'menu' (the old list in the Layout panel); max_inline 2 to 6 (default 4): the most view modes shown as icon buttons, the rest go under More.
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base),
-- so every section added by other migrations stays. No table, no permission change.
-- Mirror: apps/api/prisma/migrations/1042_layout_switch/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"layout_switch": {"style": "icons", "max_inline": 4}, ';
  list_marker text := '''panel'', ''data_hub'', ''map''';
  list_add text := '''panel'', ''data_hub'', ''map'', ''layout_switch''';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'layout_switch';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/layout_switch', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('style', 'max_inline') THEN errs := errs || public.reg_err_item('/sections/layout_switch/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'style' IS NOT NULL AND (jsonb_typeof(s -> 'style') IS DISTINCT FROM 'string' OR (s ->> 'style') NOT IN ('icons', 'menu')) THEN
        errs := errs || public.reg_err_item('/sections/layout_switch/style', 'invalid', 'icons or menu.');
      END IF;
      IF s -> 'max_inline' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'max_inline') IS DISTINCT FROM 'number' OR (s ->> 'max_inline') !~ '^[0-9]+$' THEN
          errs := errs || public.reg_err_item('/sections/layout_switch/max_inline', 'invalid', 'A whole number from 2 to 6.');
        ELSIF (s ->> 'max_inline')::integer < 2 OR (s ->> 'max_inline')::integer > 6 THEN
          errs := errs || public.reg_err_item('/sections/layout_switch/max_inline', 'out_of_range', 'From 2 to 6.');
        END IF;
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"layout_switch"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/layout_switch' IN def) = 0 THEN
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
VALUES ('layout_switch_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section layout_switch added to ui.features'),
        'The layout switcher style is configurable in Settings (migration 1042, LI-8, contract 0.15.1042).');
