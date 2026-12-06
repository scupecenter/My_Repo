-- 1650_grid_menus: Grid Excel features batch 1 (migration 1650): the register grid menus (sort, column value checklist, totals row)
-- are switchable in Settings > Screens > Tables (ui.features, section grid_menus: sort, filter, totals; default on). Display only.
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently, so every section added by other migrations stays. Additive; no permission change.
-- Mirror: apps/api/prisma/migrations/1650_grid_menus/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"grid_menus": {"sort": true, "filter": true, "totals": true}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''grid_menus'', ''field_pwa'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'grid_menus';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/grid_menus', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('sort', 'filter', 'totals') THEN errs := errs || public.reg_err_item('/sections/grid_menus/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/grid_menus/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"grid_menus": {"sort"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/grid_menus' IN def) = 0 THEN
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
VALUES ('grid_menus_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section grid_menus added to ui.features'),
        'Grid Excel features b1 (migration 1650): the register grid menus (sort, filter checklist, totals row) are switchable in Settings > Screens > Tables. Display only, default on. (migration 1650, contract 0.15.1650).');
